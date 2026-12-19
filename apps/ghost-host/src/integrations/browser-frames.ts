import { readArticle } from "./browser-mirror.ts";
import { BrowserCdp } from "./browser-cdp.ts";
import type { BrowserLiveEvent } from "./ports.ts";

export interface ChromeViewportFrameRequest {
  targetId: string;
  viewport?: { width: number; height: number };
  maxFps: number;
  mirrorUrl?: string;
}

export interface ChromeViewportFramesOptions {
  getCdpUrl: () => Promise<string>;
  isCurrent: () => boolean;
  onFrame: (frame: Extract<BrowserLiveEvent, { type: "frame" }>) => void;
  onMirror?: (event: Extract<BrowserLiveEvent, { type: "mirror" }>) => boolean;
  onError: () => void;
}

type Capture = ChromeViewportFrameRequest & { epoch: number };
type Attachment = { targetId: string; sessionId: string; viewport?: ChromeViewportFrameRequest["viewport"] };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// Native windows can be taller than a remote viewer on a portrait display.
// Keep the same total pixel budget and the stricter requested viewport limit.
function dimensions(width: unknown, height: unknown, native = false): { width: number; height: number } {
  if (typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 2560 || height < 1 || height > (native ? 2560 : 1600) || width * height > 2560 * 1600) throw new Error("Invalid private viewport size");
  return { width, height };
}

function base64Digit(code: number): number {
  if (code >= 65 && code <= 90) return code - 65;
  if (code >= 97 && code <= 122) return code - 71;
  if (code >= 48 && code <= 57) return code + 4;
  return code === 43 ? 62 : 63;
}

// Read only JPEG marker bytes; decoding the entire pixel payload would allocate up to 8 MiB per frame.
function base64Byte(data: string, offset: number): number {
  const group = Math.floor(offset / 3) * 4, part = offset % 3;
  if (part === 0) return (base64Digit(data.charCodeAt(group)) << 2) | (base64Digit(data.charCodeAt(group + 1)) >> 4);
  if (part === 1) return ((base64Digit(data.charCodeAt(group + 1)) << 4) | (base64Digit(data.charCodeAt(group + 2)) >> 2)) & 0xff;
  return ((base64Digit(data.charCodeAt(group + 2)) << 6) | base64Digit(data.charCodeAt(group + 3))) & 0xff;
}

function base64Word(data: string, offset: number): number {
  return (base64Byte(data,offset) << 8) | base64Byte(data,offset + 1);
}

// Check the encoded pixels, not just the requested clip: mislabeled images break owner input mapping.
function checkedJpeg(data: unknown) {
  if (typeof data !== "string" || !data.length || data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error("Invalid private frame");
  const byteLength = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (byteLength > MAX_IMAGE_BYTES || byteLength < 4 || base64Word(data,0) !== 0xffd8) throw new Error("Invalid private frame");
  let offset = 2;
  while (offset < byteLength) {
    if (base64Byte(data,offset++) !== 0xff) break;
    while (offset < byteLength && base64Byte(data,offset) === 0xff) offset++;
    if (offset >= byteLength) break;
    const marker = base64Byte(data,offset++);
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > byteLength) break;
    const length = base64Word(data,offset);
    if (length < 2 || offset + length > byteLength) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length >= 8) return { data, width: base64Word(data,offset + 5), height: base64Word(data,offset + 3) };
      break;
    }
    offset += length;
  }
  throw new Error("Invalid private frame dimensions");
}

/** Damage-driven owner-only capture. Optional isolated article extraction; never forward daemon pixels or model-visible data. */
export class ChromeViewportFrames {
  private epoch = 0;
  private closed = false;
  private running = false;
  private mirrorTimer?: NodeJS.Timeout;
  private settleTimer?: NodeJS.Timeout;
  private lastDamage = Number.NEGATIVE_INFINITY;
  private moving = false;
  private cast?: { sessionId: string; capture: Capture; size: {width: number; height: number}; lastFrame: number };
  private castFailed = false;
  private nativeScale = 1;
  private mirrorSkipped = false;
  private mirrored = false;
  private desired?: Capture;
  private pending?: Capture;
  private timer?: NodeJS.Timeout;
  private lastStart = Number.NEGATIVE_INFINITY;
  private cdp?: BrowserCdp;
  private attachment?: Attachment;
  private stopDisconnect?: () => void;
  private stopEvents?: () => void;

  constructor(private readonly options: ChromeViewportFramesOptions) {}

  request(request: ChromeViewportFrameRequest): void {
    if (this.closed) return;
    const previous = this.desired;
    if (previous && ((previous.maxFps > 15) !== (request.maxFps > 15) || previous.mirrorUrl !== request.mirrorUrl || previous.targetId !== request.targetId || previous.viewport?.width !== request.viewport?.width || previous.viewport?.height !== request.viewport?.height)) this.invalidate();
    const now = performance.now();
    if (request.maxFps > 15 && !this.mirrored && now - this.lastDamage < 100) this.moving = true;
    this.lastDamage = now;
    if (this.moving) {
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        this.moving = false;
        this.stopMotion();
        // The physical window can catch up after a resize. Probe once per gesture.
        this.castFailed = false;
        if (this.desired && this.current(this.desired) && !this.mirrored) {
          // Repaint once at reading quality, even when the last damage was a motion frame.
          this.pending = this.desired;
          this.schedule();
        }
      }, 220).unref();
    }
    const capture: Capture = {
      targetId: request.targetId, mirrorUrl: request.mirrorUrl,
      ...(request.viewport ? { viewport: { ...request.viewport } } : {}),
      maxFps: Number.isFinite(request.maxFps) ? Math.min(30, Math.max(1, request.maxFps)) : 1,
      epoch: this.epoch,
    };
    this.desired = this.pending = capture;
    // Recompute a waiting deadline when active viewer FPS changes, without postponing the last start.
    clearTimeout(this.timer); this.timer = undefined;
    this.schedule();
  }

  invalidate(): void {
    this.epoch++;
    this.stopMotion();
    this.castFailed = false;
    clearTimeout(this.settleTimer);
    this.moving = false;
    this.lastDamage = Number.NEGATIVE_INFINITY;
    clearTimeout(this.mirrorTimer);
    this.mirrorSkipped = this.mirrored = false;
    this.desired = this.pending = undefined;
    clearTimeout(this.timer); this.timer = undefined;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.invalidate();
    this.dropConnection();
  }

  private current(capture: Capture): boolean {
    return !this.closed && capture.epoch === this.epoch && this.options.isCurrent();
  }

  private schedule(): void {
    if (this.closed || this.running || this.timer || !this.pending) return;
    if (!this.current(this.pending)) { this.invalidate(); return; }
    const delay = 1000 / (this.mirrored ? 2 : this.pending.maxFps) - (performance.now() - this.lastStart);
    if (delay > 0) {
      this.timer = setTimeout(() => { this.timer = undefined; this.schedule(); }, delay);
      this.timer.unref();
      return;
    }
    const capture = this.pending;
    this.pending = undefined;
    this.running = true;
    this.lastStart = performance.now();
    void this.capture(capture).finally(() => { this.running = false; this.schedule(); });
  }

  private stopMotion() {
    const cast = this.cast;
    this.cast = undefined;
    if (!cast || !this.cdp) return;
    // Retire the private attachment, not the daemon's independent screencast.
    // A late frame can never be mistaken for a new viewport or another document.
    if (this.attachment?.sessionId === cast.sessionId) this.attachment = undefined;
    void this.cdp.request("Target.detachFromTarget", { sessionId: cast.sessionId }).catch(() => {});
  }

  private dropConnection(): void {
    this.cast = undefined;
    const cdp = this.cdp;
    this.cdp = undefined;
    this.attachment = undefined;
    this.stopDisconnect?.(); this.stopDisconnect = undefined;
    this.stopEvents?.(); this.stopEvents = undefined;
    cdp?.close();
  }

  private fail(capture: Capture): void {
    if (!this.current(capture)) return;
    this.invalidate();
    this.dropConnection();
    this.options.onError();
  }

  private async connection(): Promise<BrowserCdp | undefined> {
    if (this.cdp) return this.cdp;
    const url = await this.options.getCdpUrl();
    if (this.closed) return;
    const cdp = await BrowserCdp.connect(url, { imageResponses: true });
    if (this.closed) { cdp.close(); return; }
    this.cdp = cdp;
    this.stopDisconnect = cdp.onDisconnect(() => {
      if (this.cdp !== cdp) return;
      const desired = this.desired;
      this.dropConnection();
      if (desired) this.fail(desired);
    });
    this.stopEvents = cdp.onEvent(event => {
      if (event.method === "Target.detachedFromTarget" && event.params.sessionId === this.attachment?.sessionId) {
        this.attachment = undefined;
        this.cast = undefined;
      }
      const cast = this.cast;
      if (!cast || event.method !== "Page.screencastFrame" || event.sessionId !== cast.sessionId) return;
      const { data, sessionId, metadata } = event.params;
      if (typeof sessionId !== "number") return;
      void cdp.request("Page.screencastFrameAck", { sessionId }, cast.sessionId).catch(() => {});
      const size = cast.size;
      if (!this.current(cast.capture) || !this.moving || this.attachment?.sessionId !== cast.sessionId) return;
      let image;
      try { image = checkedJpeg(data); } catch { return; }
      const wrongPixels = image.width !== size.width || image.height !== size.height;
      if ((!cast.capture.viewport && wrongPixels) || !metadata || typeof metadata !== "object" || !("deviceWidth" in metadata) || !("deviceHeight" in metadata) ||
          metadata.deviceWidth !== size.width || metadata.deviceHeight !== size.height) {
        // macOS may keep a 500px physical window for a 359px emulated phone.
        // Never send its extra pixels or wait for an impossible matching frame.
        this.castFailed = true;
        this.stopMotion();
        this.pending = this.desired;
        this.schedule();
        return;
      }
      if (wrongPixels) return;
      cast.lastFrame = performance.now();
      this.options.onFrame({ type: "frame", data: image.data, ...size });
    });
    return cdp;
  }

  private async attach(cdp: BrowserCdp, capture: Capture): Promise<string | undefined> {
    if (this.attachment?.targetId === capture.targetId) return this.attachment.sessionId;
    const previous = this.attachment;
    this.attachment = undefined;
    if (previous) await cdp.request("Target.detachFromTarget", { sessionId: previous.sessionId });
    if (!this.current(capture)) return;
    const attached = await cdp.request("Target.attachToTarget", { targetId: capture.targetId, flatten: true });
    if (typeof attached.sessionId !== "string" || !attached.sessionId) throw new Error("Missing private capture attachment");
    if (this.closed || this.cdp !== cdp) return;
    this.attachment = { targetId: capture.targetId, sessionId: attached.sessionId };
    return attached.sessionId;
  }

  private async capture(capture: Capture): Promise<void> {
    try {
      if (!capture.targetId) throw new Error("Missing private capture target");
      if (capture.viewport) dimensions(capture.viewport.width, capture.viewport.height);
      const cdp = await this.connection();
      if (!cdp || !this.current(capture)) return;
      const sessionId = await this.attach(cdp, capture);
      const attachment = this.attachment;
      if (!sessionId || !this.current(capture) || attachment?.sessionId !== sessionId) return;
      // A clipped screenshot restores this CDP session's metrics, not the
      // daemon's. Without them Chromium can silently lay out a 359px page
      // at the Mac window minimum (500px) after the very first frame.
      const viewport = capture.viewport;
      if (viewport?.width !== attachment.viewport?.width || viewport?.height !== attachment.viewport?.height) {
        if (viewport) await cdp.request("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false }, sessionId);
        else await cdp.request("Emulation.clearDeviceMetricsOverride", {}, sessionId);
        attachment.viewport = viewport;
        if (!this.current(capture) || this.attachment !== attachment) return;
      }
      if (capture.mirrorUrl && this.options.onMirror && !this.mirrorSkipped) {
        const article = await readArticle(cdp, sessionId, capture.mirrorUrl).catch(() => null);
        if (!this.current(capture)) return;
        clearTimeout(this.mirrorTimer);
        if (article && this.options.onMirror(article)) {
          this.mirrored = true;
          // Off-screen edits do not always produce viewport damage.
          this.mirrorTimer = setTimeout(() => {
            if (this.current(capture) && this.desired) this.request(this.desired);
          }, 2000).unref();
          return;
        }
        this.mirrored = false;
        this.mirrorSkipped = true;
      }
      if (this.moving && capture.maxFps > 15 && !this.castFailed) {
        if (!this.cast) {
          // A native window owns its viewport. Measure once per motion burst,
          // then let the compositor scale Retina frames before JPEG encoding.
          let viewport = capture.viewport;
          if (!viewport) {
            const { cssVisualViewport: visual } = await cdp.request("Page.getLayoutMetrics", {}, sessionId);
            if (!this.current(capture) || this.attachment?.sessionId !== sessionId || !this.moving) return;
            if (!visual || typeof visual !== "object" || !("clientWidth" in visual) || !("clientHeight" in visual)) throw new Error("Missing native viewport");
            viewport = dimensions(visual.clientWidth, visual.clientHeight, true);
          }
          const cast = this.cast = { sessionId, capture, size: viewport, lastFrame: performance.now() };
          try {
            await cdp.request("Page.startScreencast", { format: "jpeg", quality: 50, everyNthFrame: 1,
              ...(!capture.viewport && { maxWidth: viewport.width, maxHeight: viewport.height }) }, sessionId);
          } catch {
            if (this.cast !== cast) return;
            this.cast = undefined;
            this.castFailed = true;
          }
        }
        if (!this.current(capture) || this.attachment?.sessionId !== sessionId) return;
        if (this.cast && performance.now() - this.cast.lastFrame < 180) return;
        // A scroll boundary can be still even while input continues. Probe with
        // a verified screenshot but let the private cast resume on more damage.
        if (this.cast) this.cast.lastFrame = performance.now();
      }
      const motionAtStart = this.cast?.lastFrame;
      const metrics = await cdp.request("Page.getLayoutMetrics", {}, sessionId);
      if (!this.current(capture)) return;
      const visual = metrics.cssVisualViewport;
      if (!visual || typeof visual !== "object" || !("pageX" in visual) || !("pageY" in visual) || !("clientWidth" in visual) || !("clientHeight" in visual) || typeof visual.pageX !== "number" || !Number.isFinite(visual.pageX) || typeof visual.pageY !== "number" || !Number.isFinite(visual.pageY)) throw new Error("Missing private CSS viewport");
      const size = capture.viewport ?? dimensions(visual.clientWidth, visual.clientHeight, true);
      // Native panels can move between 1x and Retina displays. Ask Chrome
      // to scale before encoding; never forward mismatched pixels as CSS.
      let scale = capture.viewport ? 1 : this.nativeScale;
      for (let attempt = 0; attempt < 2; attempt++) {
        this.lastStart = performance.now();
        const result = await cdp.request("Page.captureScreenshot", {
          format: "jpeg", quality: capture.maxFps <= 15 ? 65 : this.moving ? 50 : 88, fromSurface: true,
          clip: { x: visual.pageX, y: visual.pageY, ...size, scale },
          captureBeyondViewport: false,
        }, sessionId);
        if (!this.current(capture) || this.attachment?.sessionId !== sessionId || motionAtStart !== this.cast?.lastFrame) return;
        const image = checkedJpeg(result.data);
        if (image.width === size.width && image.height === size.height) {
          if (!capture.viewport) this.nativeScale = scale;
          this.options.onFrame({ type: "frame", data: image.data, ...size });
          return;
        }
        if (capture.viewport) break;
        if (scale === 1 && image.width === size.width * 2 && image.height === size.height * 2) scale = 0.5;
        else if (scale === 0.5) scale = 1;
        else break;
      }
      throw new Error("Invalid private frame dimensions");
    } catch {
      // Protocol responses and page pixels never enter error messages, logs, or model results.
      this.fail(capture);
    }
  }
}
