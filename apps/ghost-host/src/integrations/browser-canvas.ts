import { createHash, randomUUID } from "node:crypto";
import { BrowserCdp } from "./browser-cdp.ts";
import { CommandError } from "../core/errors.ts";
import { NoEffect } from "../core/effects.ts";

export interface CanvasRead { index: number; since?: string }
export interface CanvasPoint { x: number; y: number }
export interface CanvasAction extends CanvasPoint { view: string; to?: CanvasPoint }
export interface CanvasPage { targetId: string; sessionId: string; documentId: string; context: number; url: string }
interface Bounds extends CanvasPoint { width: number; height: number }
interface Geometry extends Bounds {
  id: number; count: number; left: number; top: number; scale: number;
  viewportWidth: number; viewportHeight: number;
}

// Runs only in the Host's isolated top-frame world. Do not call getContext:
// the page may use WebGL, a transferred OffscreenCanvas, or a tainted 2D canvas.
const geometry = `function(index, url, points) {
  if (window !== top || document.visibilityState !== "visible" || location.href !== url ||
      !/^https?:$/.test(location.protocol) || visualViewport?.scale !== 1) return null;
  // Preserve existing light-DOM indices. Bound host discovery on large apps;
  // closed roots and frame documents are intentionally outside this world.
  const roots = [document], visible = [];
  let budget = 12000;
  for (const root of roots) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    while (budget > 0 && roots.length < 64 && walk.nextNode()) {
      budget--;
      if (walk.currentNode.shadowRoot) roots.push(walk.currentNode.shadowRoot);
    }
    if (budget <= 0 || roots.length >= 64) break;
  }
  for (const root of roots) {
    const nodes = root.querySelectorAll("canvas");
    for (let i=0; i<Math.min(nodes.length, 256) && visible.length<32; i++) {
      const e = nodes[i], r = e.getBoundingClientRect();
      const x = Math.max(0, Math.floor(r.left)), y = Math.max(0, Math.floor(r.top));
      const width = Math.min(innerWidth, Math.ceil(r.right)) - x, height = Math.min(innerHeight, Math.ceil(r.bottom)) - y;
      if (width > 0 && height > 0 && e.checkVisibility({opacityProperty:true, visibilityProperty:true})) visible.push({e,x,y,width,height});
    }
  }
  const found = visible[index-1];
  if (!found) return null;
  const {e,x,y,width,height} = found;
  const hit = (px,py) => {
    let node = document.elementFromPoint(px,py);
    for (let depth=0; node?.shadowRoot && depth<64; depth++) {
      const next = node.shadowRoot.elementFromPoint(px,py);
      if (!next || next === node) break;
      node = next;
    }
    return node;
  };
  if (points.some(p => !Number.isSafeInteger(p.x) || !Number.isSafeInteger(p.y) ||
      p.x < 0 || p.y < 0 || p.x >= width || p.y >= height || hit(x+p.x, y+p.y) !== e)) return null;
  const ids = globalThis.__ghostSurfaceIds ??= { ids:new WeakMap(), serial:0 };
  if (!ids.ids.has(e)) ids.ids.set(e, ++ids.serial);
  return {id:ids.ids.get(e), count:visible.length, x,y,width,height, left:x+scrollX,top:y+scrollY,
    scale:1/devicePixelRatio, viewportWidth:innerWidth, viewportHeight:innerHeight};
}`;

export function stroke(point: CanvasAction): CanvasPoint[] {
  const path = [{ x: point.x, y: point.y }];
  if (point.to) {
    const { x, y } = point.to;
    const n = Math.max(1, Math.min(32, Math.ceil(Math.hypot(x-point.x,y-point.y)/8)));
    for (let i = 1; i <= n; i++) path.push({ x: Math.round(point.x+(x-point.x)*i/n), y: Math.round(point.y+(y-point.y)*i/n) });
  }
  return path;
}

const stale = () => new NoEffect("Canvas changed, covered or unavailable. Take a fresh browser_screenshot with canvas:1 or ask the owner to interact live.");

/** One ephemeral digest, not a pixel cache. Owner-stream frames are never a source of model observations. */
export class CanvasObserver {
  private pixels?: { cdp: BrowserCdp; sessionId:string; targetId:string };
  private timer?: ReturnType<typeof setTimeout>;
  private last?: { view: string; digest: string; index: number };
  constructor(private readonly endpoint: string, private readonly cdp: BrowserCdp) {}
  invalidate() { this.last = undefined; }

  close() {
    clearTimeout(this.timer);
    this.pixels?.cdp.close();
    this.pixels = undefined;
    this.invalidate();
  }

  private async attach(targetId:string, check:() => void) {
    clearTimeout(this.timer);
    if (this.pixels?.targetId === targetId) return this.pixels;
    this.pixels?.cdp.close();
    this.pixels = undefined;
    const cdp = await BrowserCdp.connect(this.endpoint,{imageResponses:true});
    try {
      const {sessionId} = await cdp.request("Target.attachToTarget",{targetId,flatten:true});
      if (typeof sessionId !== "string") throw stale();
      check();
      cdp.onDisconnect(() => { if (this.pixels?.cdp === cdp) this.pixels = undefined; });
      return this.pixels = { cdp,sessionId,targetId };
    } catch (error) { cdp.close(); throw error; }
  }

  private async bounds(page: CanvasPage, index: number, points: CanvasPoint[]) {
    const response = await this.cdp.request("Runtime.callFunctionOn", {
      executionContextId: page.context, functionDeclaration: geometry, returnByValue: true,
      arguments: [{ value:index }, { value:page.url }, { value:points }],
    }, page.sessionId);
    const value = (response.result as { value?: Geometry } | undefined)?.value;
    if (response.exceptionDetails || !value || ![value.x,value.y,value.width,value.height].every(Number.isSafeInteger) ||
        value.width < 1 || value.height < 1 || Math.max(value.width,value.height) > 4096 || value.width*value.height > 4_194_304 ||
        !Number.isFinite(value.scale) || value.scale <= 0 || value.scale > 4) throw stale();
    return value;
  }

  private async observe(page: CanvasPage, index: number, points: CanvasPoint[], check: () => void) {
    const box = await this.bounds(page, index, points);
    // Keep the large image response away from the credential observer's strict message limit.
    const connection = await this.attach(page.targetId,check);
    const { cdp:pixels, sessionId } = connection;
    try {
      check();
      const { data } = await pixels.request("Page.captureScreenshot", {
        format:"png", fromSurface:true, captureBeyondViewport:false,
        clip:{ x:box.left, y:box.top, width:box.width, height:box.height, scale:box.scale },
      }, sessionId);
      if (typeof data !== "string" || data.length > 11_184_812) throw new CommandError("unavailable", "Canvas image unavailable or too large");
      const header = Buffer.from(data.slice(0, 32), "base64");
      if (header.length < 24 || header.readUInt32BE(0) !== 0x89504e47 ||
          header.readUInt32BE(16) !== box.width || header.readUInt32BE(20) !== box.height) throw stale();
      if (JSON.stringify(await this.bounds(page, index, points)) !== JSON.stringify(box)) throw stale();
      check();
      const digest = createHash("sha256").update(JSON.stringify([page,index,box])).update(data).digest("hex");
      return { data, box, digest };
    } catch (error) {
      pixels.close();
      throw error;
    } finally {
      if (this.pixels === connection) this.timer = setTimeout(() => {
        if (this.pixels === connection) pixels.close();
      },10_000).unref();
    }
  }

  async read(page: CanvasPage, request: CanvasRead, check: () => void) {
    const { data, box, digest } = await this.observe(page,request.index,[],check);
    const unchanged = !!this.last && this.last.view === request.since && this.last.digest === digest;
    const view = unchanged ? this.last!.view : randomUUID();
    this.last = { view, digest, index:request.index };
    const { count, x, y, width, height } = box;
    return { canvas:{ index:request.index, count, view, x, y, width, height, unchanged }, ...(!unchanged && { image:data }) };
  }

  async perform(page: CanvasPage, action: CanvasAction, check: () => void) {
    const last = this.last;
    if (!last || last.view !== action.view) throw stale();
    const path = stroke(action);
    const { box, digest } = await this.observe(page,last.index,path,check);
    if (last !== this.last || digest !== last.digest) throw stale();
    check();
    this.invalidate();
    const dispatch = (type: string, p: CanvasPoint) => this.cdp.request("Input.dispatchMouseEvent", {
      type, button:"left", buttons:type === "mouseReleased" ? 0 : 1, clickCount:type === "mouseMoved" ? 0 : 1, x:p.x+box.x, y:p.y+box.y,
    },page.sessionId);
    // Once down has been attempted a transport failure is uncertain. Never replay the gesture.
    await dispatch("mousePressed",path[0]!);
    let current = path[0]!;
    try {
      for (const p of path.slice(1)) {
        try { check(); }
        catch { throw new CommandError("unavailable", "Canvas gesture interrupted; inspect the result before continuing"); }
        current = p;
        await dispatch("mouseMoved",p);
      }
    } finally { await dispatch("mouseReleased",current); }
  }
}
