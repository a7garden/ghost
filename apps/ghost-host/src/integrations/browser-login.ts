import { randomBytes } from "node:crypto";
import { CommandError } from "../core/errors.ts";
import { BrowserCdp, type CdpEvent, type CdpDisconnect } from "./browser-cdp.ts";
import { CanvasObserver, type CanvasAction, type CanvasRead } from "./browser-canvas.ts";
import type { BrowserLiveInput, LoginDestination } from "./ports.ts";
import { NoEffect } from "../core/effects.ts";
import type { PlanResult, TextWatch } from "./browser-plan.ts";
import { watchDocument } from "./browser-plan-watch.ts";
import type { BrowserInspection, BrowserPoint } from "@ghost/contract";
import { inspectElement, isInspection } from "./browser-inspect.ts";
import { pageObservation } from "./browser-observation.ts";
import { chromeLoginScript } from "./login-capture-chrome-script.ts";
import type { LoginCapture, LoginField, LoginPage, LoginEdit } from "./login-capture.ts";

interface Metadata { fields: LoginField[]; focused: string | null; clicked: string | null; documentId?: string; url?: string; origin?: string; privacyFocus?: string }
function metadata(value: unknown): Metadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.fields) || data.fields.length > 512) return null;
  const fields: LoginField[] = [];
  for (const item of data.fields) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const field = item as Record<string, unknown>;
    if (Object.keys(field).some(key => !["id","form","kind","length","start","end","score"].includes(key)) || typeof field.id !== "string" || field.id.length > 256 || typeof field.form !== "string" || field.form.length > 256 || !["username","password","sensitive","submit","other"].includes(String(field.kind)) || !Number.isSafeInteger(field.length) || Number(field.length) < 0 || Number(field.length) > 65536 || ![field.start,field.end].every(v => v === null || Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= Number(field.length)) || typeof field.score !== "number" || !Number.isFinite(field.score) || field.score < 0 || field.score > 200) return null;
    fields.push(field as unknown as LoginField);
  }
  return { fields, focused: typeof data.focused === "string" ? data.focused : null, clicked: typeof data.clicked === "string" ? data.clicked : null, ...(typeof data.documentId === "string" && data.documentId.length <= 128 ? {documentId:data.documentId} : {}), ...(typeof data.url === "string" && data.url.length <= 65536 ? {url:data.url} : {}), ...(typeof data.origin === "string" && data.origin.length <= 2048 ? {origin:data.origin} : {}), ...(typeof data.privacyFocus === "string" && /^n[0-9]{1,12}$/.test(data.privacyFocus) ? {privacyFocus:data.privacyFocus} : {}) };
}
function evaluation(result: Record<string, unknown>): unknown {
  const remote = result.result;
  if (result.exceptionDetails || !remote || typeof remote !== "object" || !("value" in remote)) throw new CommandError("unavailable", "Private browser observation failed");
  return remote.value;
}
interface PageAttachment {
  targetId: string; sessionId: string; frameId: string; url: string; context?: number; documentId?: string; ready: Promise<void>;
  parent?: PageAttachment;
  frames: Map<string,string>;
  contexts: Map<number,string>;
  initialModes: Map<number,{native:boolean;api:boolean}>;
}
export interface LoginObserver {
  privacyScope?: string;
  readonly ended: boolean;
  snapshot(targetId?: string, point?: { x: number; y: number }): Promise<LoginPage | null>;
  updateMode?(): Promise<void>;
  selectAll?(targetId?: string): Promise<boolean>;
  invalidateCanvas?(): void;
  soleTarget?(): { id:string; url:string } | null;
  canvas?(targetId: string, url: string, request: CanvasRead | CanvasAction, check: () => void): Promise<unknown>;
  mouse?(targetId: string, input: Extract<BrowserLiveInput, { type:"mouse" }>): Promise<void>;
  insertText?(page: LoginPage, text: string): Promise<void>;
  fillLogin?(page: LoginPage, destination: LoginDestination, value: string): Promise<void>;
  watchText?(watch: TextWatch): Promise<PlanResult>;
  inspect?(targetId: string, point: BrowserPoint): Promise<BrowserInspection>;
  observePage?(kind: "url" | "title" | "text" | "wait", text?: string): Promise<string | boolean | null>;
  close(): void;
  ownerKey?(key: string): Promise<void>;
}
interface ChromeOptions {
  isCurrent(): boolean;
  pointer?(targetId: string, point: { x: number; y: number; width: number; height: number; moving?: boolean }): void;
  nativeAllowed(): boolean;
  ownerApiActive(): boolean;
  activity(): void;
  secret(page: LoginPage, kind: "password" | "sensitive"): void;
  privacy(page: LoginPage | null, scope: string, edit: LoginEdit | null): void;
  windowClosed(observer: LoginObserver): void;
  ended(observer: LoginObserver, reason: CdpDisconnect): void;
}

/** Chrome's real separate V8 world is the only source of native-window input payloads. */
export class ChromeLoginObserver implements LoginObserver {
  privacyScope?: string;
  private readonly world = `ghost-login-${randomBytes(16).toString("hex")}`;
  private readonly binding = `ghostLogin${randomBytes(16).toString("hex")}`;
  private readonly controller = `ghostController${randomBytes(16).toString("hex")}`;
  private readonly pages = new Map<string, PageAttachment>();
  private readonly keys = new Set<{ key:string; resolve():void; reject(error:Error):void; timer:NodeJS.Timeout }>();
  private closed = false;
  private closedError?: CommandError;
  get ended() { return this.closed; }
  private readonly surfaces: CanvasObserver;
  private constructor(private readonly cdp: BrowserCdp, private readonly capture: LoginCapture, private readonly options: ChromeOptions, endpoint: string) {
    this.surfaces = new CanvasObserver(endpoint, cdp);
    cdp.onEvent(event => this.event(event));
    cdp.onDisconnect(reason => {
      if (this.closed) return;
      this.closed = true;
      this.surfaces.close();
      this.closedError = new CommandError("unavailable",`Private Chrome observation ended (${reason.cause}; ${reason.stage}${reason.closeCode === undefined ? "" : `; ${reason.closeCode}`})`);
      for (const pending of this.keys) { clearTimeout(pending.timer); pending.reject(this.closedError); }
      this.keys.clear();
      this.capture.clear(); this.pages.clear(); this.options.ended(this,reason);
    });
  }
  static async start(endpoint: string, capture: LoginCapture, options: ChromeOptions) {
    const cdp = await BrowserCdp.connect(endpoint), observer = new ChromeLoginObserver(cdp, capture, options, endpoint);
    try {
      await cdp.request("Target.setAutoAttach", { autoAttach:true, waitForDebuggerOnStart:true, flatten:true, filter:[{type:"page",exclude:false},{exclude:true}] });
      await cdp.request("Target.getTargets"); // Ordered barrier after auto-attach's existing-target events.
      await Promise.all([...observer.pages.values()].map(page => page.ready));
      if (!observer.pages.size) throw new CommandError("unavailable", "Private browser page is unavailable");
      return observer;
    } catch (error) { observer.close(); throw error; }
  }
  private event(event: CdpEvent) {
    if (this.closed) return;
    if (event.method === "Target.attachedToTarget") {
      const info = event.params.targetInfo;
      if (!info || typeof info !== "object" || !("type" in info) || !["page","iframe"].includes(String(info.type)) || !("targetId" in info) || typeof info.targetId !== "string" || typeof event.params.sessionId !== "string") return;
      const parent = event.sessionId ? this.pages.get(event.sessionId) : undefined;
      if (info.type === "iframe" && !parent) return;
      const page: PageAttachment = { targetId:info.targetId, sessionId:event.params.sessionId, frameId:"", url:"about:blank", ready:Promise.resolve(), frames:new Map(), contexts:new Map(), initialModes:new Map(), ...(parent ? {parent} : {}) };
      this.pages.set(page.sessionId, page);
      page.ready = this.setup(page, info.type === "page" && "openerId" in info && event.params.waitingForDebugger === true);
      void page.ready.catch(() => { this.capture.clear(); });
      return;
    }
    if (event.method === "Target.detachedFromTarget" && typeof event.params.sessionId === "string") {
      const removed = this.pages.get(event.params.sessionId);
      this.pages.delete(event.params.sessionId);
      if (removed) this.capture.forgetTarget(removed.targetId);
      if (removed && !removed.parent && ![...this.pages.values()].some(page=>!page.parent)) this.options.windowClosed(this);
      return;
    }
    const page = event.sessionId ? this.pages.get(event.sessionId) : undefined;
    if (!page) return;
    if (event.method === "Runtime.executionContextsCleared") { page.context = undefined; page.documentId = undefined; page.contexts.clear(); page.initialModes.clear(); this.options.privacy(null,"",null); }
    if (event.method === "Runtime.executionContextDestroyed" && typeof event.params.executionContextId === "number") {
      page.contexts.delete(event.params.executionContextId);
      page.initialModes.delete(event.params.executionContextId);
      if (page.context === event.params.executionContextId) page.context = undefined;
    }
    if (event.method === "Runtime.executionContextCreated") {
      const context = event.params.context;
      if (context && typeof context === "object" && "name" in context && context.name === this.world && "id" in context && typeof context.id === "number" && "auxData" in context && context.auxData && typeof context.auxData === "object" && "frameId" in context.auxData && typeof context.auxData.frameId === "string") {
        page.contexts.set(context.id,context.auxData.frameId);
        page.initialModes.set(context.id,{native:this.options.nativeAllowed(),api:this.options.ownerApiActive()});
        if (context.auxData.frameId === page.frameId) page.context = context.id;
        void this.setMode(page).catch(() => this.capture.clear());
      }
    }
    if (event.method === "Page.frameAttached" && typeof event.params.frameId === "string") page.frames.set(event.params.frameId,"about:blank");
    if (event.method === "Page.frameDetached" && typeof event.params.frameId === "string") {
      page.frames.delete(event.params.frameId);
      for (const [context,frame] of page.contexts) if (frame === event.params.frameId) { page.contexts.delete(context); page.initialModes.delete(context); }
      this.options.privacy(null,"",null);
    }
    if (event.method === "Page.frameNavigated") {
      const frame = event.params.frame;
      if (frame && typeof frame === "object" && "id" in frame && typeof frame.id === "string" && "url" in frame && typeof frame.url === "string") {
        page.frames.set(frame.id,frame.url);
        if (!("parentId" in frame)) { page.frameId = frame.id; page.url = frame.url; page.documentId = undefined; }
        this.options.privacy(null,"",null);
      }
    }
    if (event.method === "Page.navigatedWithinDocument" && typeof event.params.frameId === "string" && typeof event.params.url === "string") {
      page.frames.set(event.params.frameId,event.params.url);
      if (event.params.frameId === page.frameId) page.url = event.params.url;
      this.options.privacy(null,"",null);
    }
    const contextId = event.params.executionContextId;
    const frameId = typeof contextId === "number" ? page.contexts.get(contextId) : undefined;
    if (event.method !== "Runtime.bindingCalled" || event.params.name !== this.binding || !frameId || !page.frames.has(frameId) || typeof event.params.payload !== "string" || event.params.payload.length > 256 * 1024) return;
    let message: Record<string, unknown>;
    try { message = JSON.parse(event.params.payload); } catch { return; }
    if (!message || typeof message !== "object") return;
    // Separate from owner input and login authority. Only a trusted, top-frame
    // pointer event during an in-flight agent click can paint a cursor.
    if (message.type === "agent-pointer") {
      if (page.parent || page.context !== contextId || this.options.ownerApiActive()) return;
      const { x, y, width, height } = message;
      if (typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number" &&
          x >= 0 && y >= 0 && x < width && y < height && width <= 2560 && height <= 2560 && width * height <= 2560 * 1600)
        this.options.pointer?.(page.targetId, { x, y, width, height, ...(message.moving === true ? { moving: true } : {}) });
      return;
    }
    if (message.ownerApi === true && message.type === "activity" && typeof message.key === "string") {
      for (const pending of this.keys) if (pending.key === message.key) { this.keys.delete(pending); clearTimeout(pending.timer); pending.resolve(); }
    }
    const meta = metadata(message.meta);
    if (!meta || !meta.documentId || !this.options.isCurrent() || message.ownerApi === true) return; // API bytes are recorded once by the Host.
    const root = this.rootPage(page);
    const rootEvent = !page.parent && contextId === page.context;
    const observed = rootEvent ? this.page(page,meta) : root.documentId ? {targetId:root.targetId,documentId:root.documentId,url:root.url,origin:new URL(root.url).origin,fields:[],focused:null,clicked:null} : null;
    // Only this named isolated world, in a currently attached frame, may emit privacy data.
    // Child contexts never reach LoginCapture.edit/submit, even with plausible field metadata.
    const allowed = message.allowed === true;
    if (message.type === "privacy-boundary") {
      if (allowed) this.options.privacy(null,"",null);
      return;
    }
    if (message.type === "privacy-edit") {
      if (!allowed || !observed || typeof message.scope !== "string" || !/^n[0-9]{1,12}$/.test(message.scope)) return;
      const edit = message.edit;
      if (!edit || typeof edit !== "object" || !("type" in edit)) return;
      let operation: LoginEdit = {type:"unknown"};
      if (edit.type === "insert" && "text" in edit && typeof edit.text === "string" && edit.text.length <= 65536 && !edit.text.includes("\0")) operation = {type:"insert",text:edit.text};
      else if (edit.type === "backspace" || edit.type === "delete") operation = {type:edit.type};
      this.options.activity();
      this.options.privacy(observed,JSON.stringify([page.sessionId,frameId,meta.documentId,message.scope]),operation);
      return;
    }
    if (!rootEvent) {
      if (allowed && message.type === "activity") this.options.activity();
      return;
    }
    if (!observed) return;
    // The isolated flag is stamped before event delivery. Mode changes are acknowledged before model I/O.
    if (message.type === "privacy" && typeof message.text === "string" && message.text.length <= 65536 && !message.text.includes("\0")) {
      const descriptor = metadata({fields:[message.field],focused:null,clicked:null})?.fields[0];
      if (this.capture.protectPan(observed,message.text,descriptor?.form) && allowed) this.options.activity();
      return;
    }
    if (allowed && (message.type === "activity" || message.type === "submit")) this.options.activity();
    if (message.type === "submit" && allowed && typeof message.form === "string") this.capture.submit(observed,message.form);
    if (message.type !== "edit") return;
    const descriptor = metadata({ fields:[message.field], focused:null, clicked:null })?.fields[0];
    const edit = message.edit;
    if (!descriptor || !edit || typeof edit !== "object" || !("type" in edit)) return;
    let operation: LoginEdit = {type:"unknown"};
    if (edit.type === "insert" && "text" in edit && typeof edit.text === "string" && edit.text.length <= 65536 && !edit.text.includes("\0")) operation = {type:"insert",text:edit.text};
    else if (edit.type === "backspace" || edit.type === "delete") operation = {type:edit.type};
    if (allowed && operation.type !== "unknown") this.options.activity();
    if (!observed.fields.some(field=>field.id === descriptor.id)) {
      if (allowed) this.options.privacy(observed,JSON.stringify([page.sessionId,frameId,meta.documentId,descriptor.id]),operation);
      return;
    }
    this.capture.edit(observed,descriptor,operation,allowed);
    if (descriptor.kind === "sensitive" || descriptor.kind === "password" && operation.type !== "unknown") this.options.secret(observed,descriptor.kind);
  }
  private async setup(page: PageAttachment, popup: boolean) {
    let stage = "Page.enable";
    let resumeSent = false;
    try {
      const attach = () => this.cdp.request("Target.setAutoAttach",{autoAttach:true,waitForDebuggerOnStart:true,flatten:true,filter:[{type:"iframe",exclude:false},{exclude:true}]},page.sessionId);
      const bind = () => this.cdp.request("Runtime.addBinding",{name:this.binding,executionContextName:this.world},page.sessionId);
      const source = chromeLoginScript(this.controller,this.binding);
      const preload = () => this.cdp.request("Page.addScriptToEvaluateOnNewDocument",{source,worldName:this.world},page.sessionId);
      const resume = () => { resumeSent = true; return this.cdp.request("Runtime.runIfWaitingForDebugger",{},page.sessionId); };
      const enable = () => this.cdp.request("Page.enable",{},page.sessionId);
      const runtime = () => this.cdp.request("Runtime.enable",{},page.sessionId);
      if (popup) {
        // A paused window.open target can withhold Page.enable until resume.
        // Queue the binding, preload and child interception ahead of resume on
        // this session, then require every acknowledgement before admitting I/O.
        stage = "popup preload";
        await Promise.all([enable(), runtime(), bind(), preload(), attach(), resume()]);
      } else await enable();
      stage = "Page.getFrameTree";
      const tree = await this.cdp.request("Page.getFrameTree",{},page.sessionId);
      const frameTree = tree.frameTree;
      const frames: string[] = [];
      const visit = (value: unknown) => {
        if (!value || typeof value !== "object" || !("frame" in value) || !value.frame || typeof value.frame !== "object" || !("id" in value.frame) || typeof value.frame.id !== "string" || !("url" in value.frame) || typeof value.frame.url !== "string") throw new CommandError("unavailable","Private browser frame is unavailable");
        if (!page.frameId) { page.frameId = value.frame.id; page.url = value.frame.url; }
        page.frames.set(value.frame.id,value.frame.url); frames.push(value.frame.id);
        if ("childFrames" in value && Array.isArray(value.childFrames)) value.childFrames.forEach(visit);
      };
      visit(frameTree);
      if (!popup) {
        stage = "Runtime.enable";
        await runtime();
        stage = "Runtime.addBinding";
        await bind();
        stage = "Page.addScriptToEvaluateOnNewDocument";
        await preload();
        stage = "Target.setAutoAttach";
        await attach();
        stage = "Runtime.runIfWaitingForDebugger";
        await resume();
      }
      for (const frameId of frames) {
        stage = "Page.createIsolatedWorld";
        const world = await this.cdp.request("Page.createIsolatedWorld",{frameId,worldName:this.world},page.sessionId);
        if (typeof world.executionContextId !== "number") throw new CommandError("unavailable","Private browser world is unavailable");
        page.contexts.set(world.executionContextId,frameId);
        if (!page.initialModes.has(world.executionContextId)) page.initialModes.set(world.executionContextId,{native:this.options.nativeAllowed(),api:this.options.ownerApiActive()});
        if (frameId === page.frameId) page.context = world.executionContextId;
        stage = "Runtime.evaluate (install)";
        await this.cdp.request("Runtime.evaluate",{expression:source,contextId:world.executionContextId,returnByValue:true},page.sessionId);
      }
      stage = "Runtime.evaluate (mode)";
      await this.setMode(page,true);
    } catch {
      throw new CommandError("unavailable",`Private Chrome ${page.parent ? "child-frame" : "page"} capture setup failed (${stage})`);
    } finally { if (!resumeSent) await this.cdp.request("Runtime.runIfWaitingForDebugger",{},page.sessionId); }
  }
  private rootPage(page: PageAttachment) {
    while (page.parent) page = page.parent;
    return page;
  }
  private page(page: PageAttachment, meta: Metadata): LoginPage | null {
    if (page.context === undefined || !meta.documentId || !meta.url || !meta.origin) return null;
    let url: URL;
    try { url = new URL(meta.url); if (url.origin !== meta.origin || url.origin !== new URL(page.url).origin) return null; } catch { return null; }
    page.documentId = meta.documentId;
    return {targetId:page.targetId,documentId:meta.documentId,url:url.href,origin:url.origin,fields:meta.fields,focused:meta.focused,clicked:meta.clicked};
  }
  private async active(targetId?: string) {
    if (this.closed) throw this.closedError ?? new CommandError("unavailable","Private Chrome observation ended");
    for (const page of this.pages.values()) {
      if (page.parent) continue;
      if (targetId && page.targetId !== targetId) continue;
      await page.ready;
      if (page.context === undefined) continue;
      if (targetId) return page;
      const result = await this.cdp.request("Runtime.evaluate",{expression:'document.visibilityState === "visible"',contextId:page.context,returnByValue:true},page.sessionId);
      if (evaluation(result) === true) return page;
    }
    return null;
  }
  private async setMode(page: PageAttachment, required = false) {
    if (this.closed) {
      if (required) throw this.closedError ?? new CommandError("unavailable","Private Chrome observation ended");
      return;
    }
    await Promise.all([...page.contexts].filter(([,frame])=>page.frames.has(frame)).map(async ([contextId,frame]) => {
      const initial = page.initialModes.get(contextId);
      const native = this.options.nativeAllowed(), api = this.options.ownerApiActive();
      const result = await this.cdp.request("Runtime.evaluate",{expression:`(() => { const c = globalThis[${JSON.stringify(this.controller)}]; if (!c) return null; return c.native(${native},${api},${initial?.native === true},${initial?.api === true}); })()`,contextId,returnByValue:true},page.sessionId);
      if (this.closed) {
        if (required) throw this.closedError ?? new CommandError("unavailable","Private Chrome observation ended");
        return;
      }
      if (this.pages.get(page.sessionId) !== page || page.contexts.get(contextId) !== frame || !page.frames.has(frame)) return;
      let value: unknown;
      try { value = evaluation(result); }
      catch (error) {
        // A failed current controller is a lost observation capability, not a
        // healthy channel to keep reusing. Recovery belongs to the next action.
        if (required) this.cdp.close("controller-ack");
        throw error;
      }
      // A context-created probe can precede its preload. It grants no readiness;
      // setup/updateMode must later acknowledge every still-current controller.
      if (!required && value === null) return;
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 4
        || !("version" in value) || value.version !== 1
        || !("documentId" in value) || typeof value.documentId !== "string" || !value.documentId || value.documentId.length > 128
        || !("allowed" in value) || value.allowed !== native || !("ownerApi" in value) || value.ownerApi !== api) {
        if (required) this.cdp.close("controller-ack");
        throw new CommandError("unavailable","Private Chrome input controller did not acknowledge its mode");
      }
      // The authenticated controller stamps document identity; URL/origin checks
      // stay in snapshot/page observation and never gate about:blank bootstrap.
      if (!page.parent && contextId === page.context) page.documentId = value.documentId;
    }));
  }
  async updateMode() {
    if (this.closed) throw this.closedError ?? new CommandError("unavailable","Private Chrome observation ended");
    // A child listener is part of the privacy boundary, not optional background
    // work. Surface a failed/paused attachment before any model or owner I/O.
    await Promise.all([...this.pages.values()].map(async page => { await page.ready; await this.setMode(page,true); }));
  }
  async snapshot(targetId?: string, point?: {x:number;y:number}): Promise<LoginPage | null> {
    const page = await this.active(targetId);
    if (!page) return null;
    const result = await this.cdp.request("Runtime.evaluate",{expression:`globalThis[${JSON.stringify(this.controller)}]?.metadata(${point ? JSON.stringify(point) : "null"})`,contextId:page.context,returnByValue:true},page.sessionId);
    const meta = metadata(evaluation(result));
    this.privacyScope = meta?.privacyFocus;
    return meta ? this.page(page,meta) : null;
  }
  async inspect(targetId: string, point: BrowserPoint) {
    const page = await this.active(targetId);
    const executionContextId = page?.context;
    if (!page || executionContextId === undefined || !page.documentId || !/^https?:/.test(page.url))
      throw new CommandError("conflict","페이지를 다시 확인해 주세요.");
    const doc = page.documentId;
    const data = evaluation(await this.cdp.request("Runtime.callFunctionOn", {
      executionContextId, functionDeclaration: inspectElement, arguments:[{ value:point }], returnByValue:true,
    }, page.sessionId));
    if (this.closed || this.pages.get(page.sessionId) !== page || page.context !== executionContextId ||
        page.documentId !== doc || !isInspection(data))
      throw new CommandError("conflict","이 요소는 선택할 수 없습니다. 페이지가 바뀌었다면 다시 선택하세요.");
    return data;
  }
  async observePage(kind: "url" | "title" | "text" | "wait", text?: string) {
    // Chrome can retain its own hidden new-tab surface alongside the sole web page.
    // Never guess which of multiple web tabs the daemon is using.
    const pages = this.webRoots();
    if (pages.length !== 1) return null;
    const page = pages[0]!;
    await page.ready;
    const executionContextId = page.context;
    if (executionContextId === undefined || !page.documentId) return null;
    const result = evaluation(await this.cdp.request("Runtime.callFunctionOn", {
      executionContextId, functionDeclaration: pageObservation,
      arguments: [{ value: kind }, { value: text ?? "" }], awaitPromise: true, returnByValue: true,
    }, page.sessionId));
    const current = this.webRoots();
    if (current.length !== 1 || current[0] !== page || executionContextId !== page.context || this.closed)
      throw new CommandError("conflict", "Browser page changed; observe again");
    if (result === null) return null;
    if (kind === "wait" && typeof result === "boolean") return result;
    if (kind !== "wait" && typeof result === "string" && result.length <= 48000) return result;
    throw new CommandError("unavailable", "Invalid browser observation");
  }
  async watchText(watch: TextWatch) {
    const roots = this.webRoots(), page = roots[0];
    if (!page || roots.length !== 1) throw new NoEffect("Use one visible Chrome tab for a read plan");
    await page.ready;
    const { sessionId, context, documentId, url } = page;
    if (context === undefined || !documentId || !/^https?:/.test(url) || new URL(url).origin !== watch.origin)
      throw new NoEffect("Browser document changed; inspect it again");
    return watchDocument(this.cdp, {
      sessionId, executionContextId: context, url, binding: this.binding,
      current: () => {
        const current = this.webRoots();
        return !this.closed && current.length === 1 && current[0] === page &&
          page.context === context && page.documentId === documentId && page.url === url;
      },
    }, watch);
  }
  private webRoots() {
    // Stock Chrome and the bundled Chromium keep different internal new-tab
    // surfaces attached. Do not drop blank, hidden or duplicate real tabs.
    return [...this.pages.values()].filter(page => !page.parent &&
      page.url !== "chrome://new-tab-page/" && page.url !== "chrome://new-tab-page-third-party/");
  }
  soleTarget() {
    const pages = this.webRoots(), current = pages[0];
    return pages.length === 1 && current?.documentId ? { id:current.targetId, url:current.url } : null;
  }
  invalidateCanvas() { this.surfaces.invalidate(); }
  async canvas(targetId: string, url: string, request: CanvasRead | CanvasAction, check: () => void) {
    const page = await this.active(targetId);
    if (!page || page.context === undefined || !page.documentId) throw new NoEffect("Take a fresh screenshot on the visible tab");
    const current = { targetId, sessionId:page.sessionId, documentId:page.documentId, context:page.context, url };
    const live = () => {
      check();
      if (this.closed || this.pages.get(page.sessionId) !== page || current.documentId !== page.documentId || current.context !== page.context)
        throw new NoEffect("Document changed; take a fresh screenshot");
    };
    live();
    return "index" in request ? this.surfaces.read(current,request,live) : this.surfaces.perform(current,request,live);
  }

  // The daemon stream omits CDP's buttons bitmask. Drawing and orbit controls
  // distinguish dragging from hover by buttons, not by the button event alone.
  async mouse(targetId: string, input: Extract<BrowserLiveInput, {type:"mouse"}>) {
    const page = await this.active(targetId);
    if (!page) throw new CommandError("conflict","브라우저 탭을 다시 확인해 주세요.");
    const { event, x, y, modifiers, deltaX, deltaY } = input;
    const button = input.button ?? (event === "wheel" || event === "move" ? "none" : "left");
    await this.cdp.request("Input.dispatchMouseEvent", {
      type: { down:"mousePressed", up:"mouseReleased", move:"mouseMoved", wheel:"mouseWheel" }[event],
      x, y, button, modifiers:modifiers ?? 0,
      buttons:event === "down" || event === "move" ? { left:1, right:2, middle:4, none:0 }[button] : 0,
      clickCount:event === "down" || event === "up" ? input.clickCount ?? 1 : 0,
      ...(event === "wheel" ? { deltaX:deltaX ?? 0, deltaY:deltaY ?? 0 } : {}),
    },page.sessionId);
  }

  // Chromium's Input.insertText can restore a *previous* editor's selection even
  // after focus moved to a canvas. Check the focused frame without reading values.
  async insertText(before: LoginPage, text: string) {
    const expected = this.privacyScope;
    const page = await this.active(before.targetId);
    const conflict = () => new CommandError("conflict","입력할 칸을 다시 선택해 주세요.");
    if (!page || page.context === undefined || page.documentId !== before.documentId || !expected) throw conflict();
    const probe = async (target: PageAttachment, contextId: number, focus?: string) =>
      evaluation(await this.cdp.request("Runtime.evaluate", {
        expression:`globalThis[${JSON.stringify(this.controller)}]?.textTarget(${JSON.stringify(focus ?? null)})`,
        contextId, returnByValue:true,
      },target.sessionId));
    let ready = await probe(page,page.context,expected);
    if (ready === "frame") {
      const children: Promise<unknown>[] = [];
      for (const target of this.pages.values()) {
        if (this.rootPage(target) !== page) continue;
        for (const [contextId,frame] of target.contexts) {
          if (frame !== page.frameId && target.frames.has(frame)) children.push(probe(target,contextId));
        }
      }
      ready = (await Promise.all(children)).some(value => value === true);
    }
    if (ready !== true || page.documentId !== before.documentId) throw conflict();
    await this.cdp.request("Input.insertText",{text},page.sessionId);
  }

  async fillLogin(before: LoginPage, destination: LoginDestination, value: string) {
    const page = await this.active(before.targetId);
    if (!page || page.context === undefined || page.documentId !== before.documentId || !before.focused || before.origin !== destination.origin)
      throw new CommandError("conflict","로그인할 페이지와 입력란을 다시 확인해 주세요.");
    destination.authorize();
    // Recheck the exact field and origin in the same isolated-world task as
    // the write. Neither page-controlled functions nor a CLI argument see the secret.
    const result = await this.cdp.request("Runtime.callFunctionOn", {
      executionContextId:page.context, returnByValue:true,
      functionDeclaration:`function(controller, id, origin, field, value) {
        if (top !== self || location.origin !== origin || document.visibilityState !== "visible" ||
            globalThis[controller]?.metadata(null)?.focused !== id) return false;
        const e = document.activeElement;
        if (!(e instanceof HTMLInputElement) || e.disabled || e.readOnly ||
            (field === "password" ? e.type !== "password" : !["email","text","tel","number"].includes(e.type))) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,value);
        e.dispatchEvent(new Event("input",{bubbles:true}));
        e.dispatchEvent(new Event("change",{bubbles:true}));
        return true;
      }`,
      arguments:[this.controller,before.focused,destination.origin,destination.field,value].map(value => ({value})),
    },page.sessionId);
    if (evaluation(result) !== true) throw new CommandError("conflict","입력할 칸을 다시 선택해 주세요.");
  }

  async selectAll(targetId?: string) {
    const page = await this.active(targetId); if (!page) return false;
    if (evaluation(await this.cdp.request("Runtime.evaluate",{expression:`globalThis[${JSON.stringify(this.controller)}]?.selectAll()`,contextId:page.context,returnByValue:true},page.sessionId)) === true) return true;
    // Chrome routes editing commands to its actual focused frame/shadow editor.
    // Do not read a child/closed-shadow value to emulate the selection in Host.
    await this.cdp.request("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",modifiers:4,commands:["selectAll"]},page.sessionId);
    await this.cdp.request("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:4},page.sessionId);
    return true;
  }
  ownerKey(key: string) {
    const result = Promise.withResolvers<void>();
    const pending = { key, resolve:result.resolve, reject:result.reject, timer:setTimeout(() => { this.keys.delete(pending); result.reject(new CommandError("unavailable","Browser key input was not observed")); },5000) };
    this.keys.add(pending);
    void result.promise.catch(() => {});
    return result.promise;
  }
  close() {
    this.closed = true;
    for (const pending of this.keys) { clearTimeout(pending.timer); pending.reject(new CommandError("unavailable","Private browser connection ended")); }
    this.keys.clear(); this.surfaces.close(); this.cdp.close(); this.pages.clear();
  }
}

