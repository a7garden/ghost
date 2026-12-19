import { developmentAddress, PreviousTabs, resumeSessionCookies, WindowChoice } from './PreviousTabs';
import { BrowserInspector } from './BrowserInspector';
import { createPortal } from 'react-dom';
import { useBrowserLogins } from './BrowserLogins';
import { AgentCursor, type Gesture } from './AgentCursor';
import { browserTransport } from './browserTransport';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, type ReactNode, type Ref, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type CompositionEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowRight, CornerDownLeft, Ellipsis, Hand, LoaderCircle, Monitor, MousePointerSquareDashed, MoveHorizontal, RotateCw, Search, Send } from 'lucide-react';
import { Button, InlineError, Input } from '../ui';
import { HostError, type BrowserInput, type BrowserLiveEvent } from '../host/client';
import { useHost } from '../host/context';
import { BrowserSearch, webDestination, type SearchHit } from './BrowserSearch';
import { useTouch } from '../ui/adaptive';

/** Frames per second asked of the host's screencast; enough to follow a Ghost at a fraction of the cost. */
const STREAM_FPS = 30;

// Finish the current decode even when frames arrive faster than the device can paint.
export function latestFramePainter<T extends object>(paint: (frame: T) => Promise<void>) {
  let waiting: T | undefined;
  let running = false;
  return async (frame: T) => {
    waiting = frame;
    if (running) return;
    running = true;
    try {
      while (waiting) {
        const current = waiting;
        waiting = undefined;
        await paint(current);
      }
    } finally { running = false; }
  };
}

// Only combine adjacent events that have not yet left the queue.
export function mergeWheel(prev: BrowserInput, next: BrowserInput) {
  if (prev.type !== 'mouse' || next.type !== 'mouse' || prev.event !== 'wheel' || next.event !== 'wheel'
    || prev.x !== next.x || prev.y !== next.y || prev.modifiers !== next.modifiers) return false;
  const dx = (prev.deltaX ?? 0) + (next.deltaX ?? 0);
  const dy = (prev.deltaY ?? 0) + (next.deltaY ?? 0);
  if (Math.abs(dx) > 10000 || Math.abs(dy) > 10000) return false;
  prev.deltaX = dx;
  prev.deltaY = dy;
  return true;
}
/** Discard only superseded movement, never down/up, a button change, or a key. */
export function mergeMove(prev: BrowserInput, next: BrowserInput) {
  if (prev.type !== 'mouse' || next.type !== 'mouse' || prev.event !== 'move' || next.event !== 'move'
    || prev.button !== next.button || prev.modifiers !== next.modifiers) return false;
  prev.x = next.x; prev.y = next.y;
  return true;
}
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 4000;
/** How far a touch may drift before the gesture becomes a drag-scroll instead of a tap. */
const TAP_SLOP_PX = 10;
/** A second press within this time and distance continues the double-click count. */
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_SLOP_PX = 8;

/** Non-printing keys that the page needs in both phases. */
export const SPECIAL_KEYS: Record<string, true> = {
  Enter: true, Tab: true, Backspace: true, Delete: true, Escape: true,
  ArrowUp: true, ArrowDown: true, ArrowLeft: true, ArrowRight: true,
  Home: true, End: true, PageUp: true, PageDown: true,
};

/** The host's modifier bits: alt=1, ctrl=2, meta=4, shift=8. Pure; tests pin it. */
export function modifierBitsOf(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
}

/** Physical keys must reach page listeners (including Canvas). Leave composition to the IME field. */
export function keyInputOf(key: string, code: string, modifiers: number, event: 'down' | 'up', keyCode?: number): BrowserInput | null {
  if (SPECIAL_KEYS[key]) return { type: 'key', event, key, code, modifiers };
  if (key.length !== 1 || (!(modifiers & 6) && !/^[ -~]$/.test(key))) return null;
  // Let the local paste event supply text instead of sending a shortcut to the Mac's clipboard.
  if ((modifiers & 6) && !(modifiers & 1) && (code === 'KeyV' || key.toLowerCase() === 'v')) return null;
  return { type: 'key', event, key, code, ...(keyCode && keyCode <= 255 ? { keyCode } : {}),
    ...(event === 'down' && (modifiers & 7) === 0 ? { text: key } : {}), modifiers };
}

/** A fixed-width site can use its desktop layout without navigating away. */
export function liveViewport(w: number, h: number, wide: boolean) {
  const width = Math.min(2560, Math.max(wide ? 1024 : 320, w));
  const height = Math.min(1600, Math.max(240, wide ? Math.round(h * width / Math.max(1, w)) : h));
  return { width, height };
}

/** WheelEvent can report CSS pixels, lines or pages. Match touch scrolling:
 * a pixel of movement on screen should move the displayed page one pixel. */
export function wheelDelta(event: Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY'>,
  box: { width: number; height: number }, frame: { width: number; height: number }) {
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const mode = event.deltaMode;
  const pixels = (value: number, page: number) => Math.max(-10000, Math.min(10000,
    value * (mode === 2 ? page : mode === 1 ? 16 / scale : 1 / scale)));
  return { deltaX: pixels(event.deltaX, frame.width), deltaY: pixels(event.deltaY, frame.height) };
}

/** Don't turn a press in a letterbox into a click at the page edge. */
export function overFrame(x: number, y: number, box: { width: number; height: number }, frame: { width: number; height: number }) {
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  return Math.abs(x - box.width / 2) * 2 <= scale * frame.width && Math.abs(y - box.height / 2) * 2 <= scale * frame.height;
}

/**
 * Where a pointer lands in the page's viewport CSS pixels: the frame letterboxes inside the box,
 * so the point scales from the shown image, not the element. Pure; tests pin it.
 */
export function viewportPoint(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number },
  frame: { width: number; height: number }): { x: number; y: number } {
  const scale = Math.min(box.width / frame.width, box.height / frame.height) || 0;
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
  return {
    x: clamp((clientX - (box.left + (box.width - frame.width * scale) / 2)) / scale, frame.width),
    y: clamp((clientY - (box.top + (box.height - frame.height * scale) / 2)) / scale, frame.height),
  };
}

const mouseButton = (button: number): 'left' | 'middle' | 'right' | 'none' => button === 1 ? 'middle' : button === 2 ? 'right' : button === 0 ? 'left' : 'none';

type Status = 'connecting' | 'live' | 'reconnecting' | 'ended';

/**
 * The owner's hands on a Ghost's browser, live, from any paired device: the Host streams the page
 * as JPEG frames and replays pointers, keys, text and IME into the same session. Nothing here
 * reaches a model. The stream pauses while the document is hidden and reconnects with backoff.
 */
export function BrowserWorkspace({ conversationId, live, paused, onClosed, toolbar, nativeAvailable }: { nativeAvailable?: boolean; toolbar?: HTMLElement | null; conversationId: string; live?: boolean; paused?: boolean; onClosed?(): void }) {
  const { client } = useHost();
  const [address, setAddress] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState('');
  const value = address ?? pageUrl;
  const field = useRef<HTMLInputElement>(null);
  const [started, setStarted] = useState(false);
  const [nativeWindow, setNativeWindow] = useState(false);
  const [separate, setSeparate] = useState(true);
  const [tools, setTools] = useState(false);
  const [embedded, setEmbedded] = useState<boolean>();
  const [ports, setPorts] = useState<number[]>([]);
  const [preview, setPreview] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void client.browserSessions().then(({ sessions, previewPorts }) => {
      if (!active) return;
      const session = sessions.find(s => s.conversationId === conversationId);
      setPorts(previewPorts ?? []);
      setPreview(session?.previewPort);
      setEmbedded(!!(session?.embedded || session?.nativeWindow));
      setNativeWindow(!!session?.nativeWindow);
      if (session) setStarted(true);
    }).catch(() => {});
    return () => { active = false; };
  }, [client, conversationId, live]);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  async function open(query: string) {
    if (busy || !query) return;
    setBusy(true);
    setError('');
    try {
      const target = webDestination(query);
      if (target === null) {
        setHits(await client.browserSearch(conversationId, query));
        return;
      }
      const dev = developmentAddress(target);
      const launch = nativeAvailable && (dev || separate) && !started && !live;
      await client.browserOpen(conversationId, target, launch ? {
        nativeWindow: true, openDevTools: dev && tools, resumeCookies: !dev && resumeSessionCookies(),
      } : {});
      if (launch) { setEmbedded(true); setNativeWindow(true); }
      const url = URL.parse(target);
      setPreview(url && ['localhost', '127.0.0.1'].includes(url.hostname) ? Number(url.port) : undefined);
      setStarted(true);
      setHits(null);
      setAddress(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '페이지를 열 수 없습니다.'); }
    finally { setBusy(false); }
  }
  function resetSession() {
    setNativeWindow(false); setEmbedded(false);
    setHits(null); setPreview(undefined); setStarted(false); setPageUrl(''); setAddress(null); setError(''); onClosed?.();
  }
  async function closePreview() {
    setBusy(true);
    try {
      await client.closePreview(conversationId);
      resetSession();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '개발 서버 보기를 닫을 수 없습니다.'); }
    finally { setBusy(false); }
  }
  const dismiss = () => {
    setHits(null);
    setAddress(null);
    setError('');
    field.current?.focus({ preventScroll: true });
  };
  const showLive = !paused && (live || started);
  const addressBar = (
    <form onSubmit={event => { event.preventDefault(); void open(value.trim()); }} className="browser-address" aria-busy={busy || undefined}>
      <label>
        <Search size={16} aria-hidden="true"/>
        <input ref={field} aria-label="웹 주소" autoComplete="off" inputMode="url" enterKeyHint="go" autoCapitalize="none" spellCheck={false} placeholder="웹 검색 또는 주소 입력" value={value} onFocus={event => event.currentTarget.select()} onChange={event => setAddress(event.target.value)}/>
      </label>
      <button type="submit" disabled={busy || !value.trim()} aria-label={busy ? '여는 중…' : '이동'} title="이동">
        {busy ? <LoaderCircle size={18} aria-hidden="true"/> : <ArrowRight size={18} aria-hidden="true"/>}
      </button>
    </form>
  );
  return <div className="browser-workspace" hidden={paused} onKeyDownCapture={event => {
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.code === 'KeyL') {
      event.preventDefault();
      event.stopPropagation();
      field.current?.focus();
      field.current?.select();
    } else if (event.key === 'Escape' && (hits || (event.target === field.current && address !== null))) {
      event.stopPropagation();
      if (!busy) dismiss();
    }
  }}>
    {(!showLive || !toolbar) && addressBar}
    {error && <p role="alert">{error}</p>}
    {!started && !live && !hits && nativeAvailable && <PreviousTabs conversationId={conversationId} open={open}/>}
    {!started && !live && !hits && nativeAvailable && <WindowChoice value={value} separate={separate}
      setSeparate={setSeparate} tools={tools} setTools={setTools}/>}
    {nativeWindow && !hits && <span className="browser-choice">독립 창과 같은 페이지 · 개발자 도구는 창에서 ⌥⌘I</span>}
    {!preview && !started && !hits && ports.length > 0 && <div className="preview-links">개발 서버
        {ports.map(port => <button key={port} disabled={busy} onClick={() => void open('http://127.0.0.1:' + port)}>localhost:{port}</button>)}
      </div>}
    {hits && <BrowserSearch hits={hits} busy={busy} open={open} close={dismiss}/>}
    {/* Search covers the current page without disconnecting the live stream or losing the reader's position. */}
    {showLive && <BrowserLiveView addressBar={toolbar ? addressBar : undefined} key={preview} hidden={!!hits} toolbar={toolbar} embedded={embedded} nativeWindow={nativeWindow} onWindowEnd={nativeWindow ? resetSession : undefined}
      conversationId={conversationId} onUrl={setPageUrl} preview={preview ? { port: preview, busy, close: closePreview } : undefined}/>}
  </div>;
}

function BrowserTools({ children, active }: { children: ReactNode; active: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: Event) => {
      const menu = ref.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);
  return <details ref={ref} className="browser-tools" data-active={active || undefined}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
    <summary aria-label="브라우저 도구" title="브라우저 도구"><Ellipsis size={18}/></summary>
    <div onClick={event => {
      if ((event.target as Element).closest('button')) ref.current!.open = false;
    }}>{children}</div>
  </details>;
}

export type LiveInputQueue = { drain(): Promise<void> };

export function BrowserLiveView({ conversationId, hidden, toolbar, addressBar, embedded, compact = false, onUrl, observe = false, gesture, preview, handoff, queue, nativeWindow, onInspectEnd, onWindowEnd }: {
  onWindowEnd?(): void;
  nativeWindow?: boolean; onInspectEnd?(): void;
  toolbar?: HTMLElement | null;
  addressBar?: ReactNode;
  hidden?: boolean; embedded?: boolean; handoff?: string; queue?: Ref<LiveInputQueue>;
  conversationId: string; compact?: boolean; onUrl?(url: string): void; observe?: boolean; gesture?: Gesture;
  preview?: { port: number; busy: boolean; close(): void };
}) {
  const { client } = useHost();
  const touch = useTouch();
  const [dragTouch, setDragTouch] = useState(false);
  const [picking, setPicking] = useState(false);
  const inspecting = picking || !!onInspectEnd;
  const closeInspector = () => { setPicking(false); onInspectEnd?.(); };
  const [wide, setWide] = useState(false);
  // The Mac owns the size of a CEF child. Waiting for a viewer-sized frame
  // there would permanently disable input. Handoffs can start without a workspace.
  const [panel, setPanel] = useState<{ id: string; fixed: boolean }>();
  const fixed = embedded ?? (panel?.id === conversationId ? panel.fixed : undefined);
  useEffect(() => {
    if (embedded !== undefined || observe) return;
    let active = true;
    void client.browserSessions().then(({ sessions }) => {
      if (active) setPanel({ id: conversationId, fixed: sessions.some(s => s.conversationId === conversationId && (s.embedded || s.nativeWindow)) });
    }).catch(() => {}); // Unknown size policy: keep the source frame and its coordinate space.
    return () => { active = false; };
  }, [client, conversationId, embedded, observe]);
  const [automatic, setAutomatic] = useState(!compact && !observe && !preview);
  const [article, setArticle] = useState<Extract<BrowserLiveEvent, { type: 'mirror' }> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const touchFieldRef = useRef<HTMLInputElement>(null);
  /** The frame size the pointer math scales into; mirrored from state so native listeners read it. */
  const dimsRef = useRef<{ width: number; height: number } | null>(null);
  const pendingViewportRef = useRef<{ width: number; height: number } | null>(null);
  const [dims, setDims] = useState<{ width: number; height: number } | null>(null);
  const [page, setPage] = useState<{ url: string; title: string } | null>(null);
  const pageUrl = page?.url;
  useEffect(() => { if (pageUrl) onUrl?.(pageUrl); }, [pageUrl, onUrl]);
  const pageOrigin = useMemo(() => {
    if (!pageUrl) return '';
    try { const url = new URL(pageUrl); return url.origin === 'null' ? pageUrl : url.origin; }
    catch { return pageUrl; }
  }, [pageUrl]);
  const [status, setStatus] = useState<Status>('connecting');
  const [endReason, setEndReason] = useState<string | null>(null);
  useEffect(() => {
    if (status === 'ended' && (endReason === 'window_closed' || endReason === null)) onWindowEnd?.();
  }, [status, endReason, onWindowEnd]);
  const [inputError, setInputError] = useState<string | null>(null);
  const statusRef = useRef<Status>('connecting');
  const abortRef = useRef<AbortController | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failuresRef = useRef(0);
  const connectRef = useRef<() => void>(() => {});
  const frameTokenRef = useRef(0);
  const inputQueueRef = useRef<Promise<void> | null>(null);
  const waitingRef = useRef<{ input: BrowserInput; generation: number } | null>(null);
  const inputGenerationRef = useRef(0);
  const logins = useBrowserLogins(conversationId, !observe && !preview && !compact && status === 'live' ? pageOrigin : null);
  const moveGateRef = useRef<{ frame: number; build?: () => BrowserInput | null }>({ frame: 0 });
  const pointerRef = useRef({
    id: null as number | null,
    clientX: 0, clientY: 0,
    downClientX: 0, downClientY: 0,
    lastWheelX: 0, lastWheelY: 0,
    wheelPendingX: 0, wheelPendingY: 0,
    scroll: false,
    moved: false,
    button: 0,
    clickCount: 1,
  });
  const lastClickRef = useRef({ x: 0, y: 0, at: 0, count: 0 });
  /** Chromium replays a composition's committed text as one more input after compositionend; skip that one. */
  const compositionGuardRef = useRef(false);
  statusRef.current = status;

  const drawFrame = useMemo(() => latestFramePainter<Extract<BrowserLiveEvent, { type: 'frame' }> & { token: number }>(async ({ data, width, height, token }) => {
    const pending = pendingViewportRef.current;
    if (pending && (pending.width !== width || pending.height !== height)) return;
    const canvas = canvasRef.current;
    if (!canvas || token !== frameTokenRef.current) return;
    const image = data instanceof HTMLVideoElement ? data : new Image();
    const url = data instanceof Blob ? URL.createObjectURL(data) : null;
    try {
      if (image instanceof HTMLImageElement) {
        image.src = url ?? `data:image/jpeg;base64,${data}`;
        await image.decode();
      }
      if (token !== frameTokenRef.current || canvasRef.current !== canvas) return;
      const pending = pendingViewportRef.current;
      if (pending && (pending.width !== width || pending.height !== height)) return;
      if (image instanceof HTMLImageElement && (image.naturalWidth !== width || image.naturalHeight !== height)) {
        dimsRef.current = null;
        setDims(null);
        setInputError('브라우저 화면 크기가 맞지 않아요. Mac 창으로 열어 주세요.');
        return;
      }
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      canvas.getContext('2d')?.drawImage(image, 0, 0);
      setArticle(null);
      const dims = dimsRef.current;
      if (!dims || dims.width !== width || dims.height !== height) {
        const next = { width, height };
        dimsRef.current = next;
        setDims(next);
      }
      pendingViewportRef.current = null;
      if (statusRef.current !== 'live' && statusRef.current !== 'ended') {
        statusRef.current = 'live';
        setStatus('live');
      }
    } catch {
      if (token === frameTokenRef.current && canvasRef.current === canvas) {
        dimsRef.current = null;
        setDims(null);
        setInputError('화면을 표시할 수 없습니다. 새 화면을 기다려 주세요.');
      }
    } finally { if (url) URL.revokeObjectURL(url); }
  }), []);

  const scheduleReconnect = useCallback(() => {
    if (statusRef.current === 'ended') return;
    statusRef.current = 'reconnecting';
    frameTokenRef.current++;
    pendingViewportRef.current = null;
    dimsRef.current = null;
    setDims(null);
    setArticle(null);
    setStatus('reconnecting');
    const attempt = ++failuresRef.current;
    if (reconnectRef.current !== null) clearTimeout(reconnectRef.current);
    reconnectRef.current = setTimeout(() => connectRef.current(), Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1)));
  }, []);

  const connect = useCallback(() => {
    if (statusRef.current === 'ended') return; // the session is over; a 404 or end line settled that
    abortRef.current?.abort();
    if (reconnectRef.current !== null) clearTimeout(reconnectRef.current);
    reconnectRef.current = null;
    if (document.visibilityState !== 'visible') return; // hidden: the effect reconnects on return
    statusRef.current = 'connecting';
    frameTokenRef.current++;
    pendingViewportRef.current = null;
    dimsRef.current = null;
    setDims(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('connecting');
    setArticle(null);
    let activeUrl: string | undefined;
    const connectedAt = performance.now();
    const receive = (event: BrowserLiveEvent) => {
      if (controller.signal.aborted) return;
      if (performance.now() - connectedAt >= BACKOFF_MAX_MS) failuresRef.current = 0;
      if (event.type === 'frame') void drawFrame({ ...event, token: frameTokenRef.current });
      else if (event.type === 'mirror' && automatic && !compact) {
        frameTokenRef.current++;
        inputGenerationRef.current++;
        pendingViewportRef.current = null;
        dimsRef.current = null;
        setDims(null);
        setArticle(event);
        statusRef.current = 'live';
        setStatus('live');
      } else if (event.type === 'page') {
        if (activeUrl && activeUrl !== event.url) {
          frameTokenRef.current++;
          inputGenerationRef.current++;
          dimsRef.current = null;
          setDims(null);
        }
        activeUrl = event.url;
        setArticle(current => current?.url === event.url ? current : null);
        setPage({ url: event.url, title: event.title });
      } else if (event.type === 'end') {
        controller.abort();
        statusRef.current = 'ended';
        frameTokenRef.current++;
        setArticle(null);
        setStatus('ended');
        setEndReason(event.reason);
      }
    };
    void browserTransport(
      (sink, signal) => client.browserLive(conversationId, STREAM_FPS, sink, signal, automatic && !compact),
      !compact && typeof RTCPeerConnection !== 'undefined'
        ? (sink, signal) => client.browserVideo(conversationId, sink, signal) : null,
      receive, controller.signal,
    ).then(() => {
      // The server closed the stream without an end line: watch again.
      if (!controller.signal.aborted) scheduleReconnect();
    }).catch((caught: unknown) => {
      if (controller.signal.aborted) return;
      // The session itself is gone (404): say so instead of hammering a dead id.
      if (caught instanceof HostError && caught.code === 'not_found') { statusRef.current = 'ended'; setStatus('ended'); setEndReason(null); return; }
      scheduleReconnect();
    });
  }, [client, conversationId, drawFrame, scheduleReconnect, automatic, compact]);
  connectRef.current = connect;

  useEffect(() => {
    statusRef.current = 'connecting';
    setStatus('connecting');
    setEndReason(null);
    setPage(null);
    setInputError(null);
    dimsRef.current = null;
    setDims(null);
    failuresRef.current = 0;
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    connectRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') connectRef.current();
      else { abortRef.current?.abort(); if (reconnectRef.current !== null) clearTimeout(reconnectRef.current); }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      inputGenerationRef.current++;
      frameTokenRef.current++;
      pendingViewportRef.current = null;
      abortRef.current?.abort();
      if (reconnectRef.current !== null) clearTimeout(reconnectRef.current);
      cancelAnimationFrame(moveGateRef.current.frame);
      moveGateRef.current = { frame: 0 };
      pointerRef.current.id = null;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [conversationId, automatic, compact]);

  // The live feed stays mounted on a transfer, its pending gestures do not.
  useLayoutEffect(() => {
    inputGenerationRef.current++;
    cancelAnimationFrame(moveGateRef.current.frame);
    moveGateRef.current = { frame: 0 };
    pointerRef.current.id = null;
    lastClickRef.current.count = 0;
    setInputError(null);
  }, [observe, handoff]);

  useImperativeHandle(queue, () => ({
    async drain() {
      if (pointerRef.current.id !== null) throw new Error('드래그를 마친 뒤 돌려주세요.');
      const generation = inputGenerationRef.current;
      await inputQueueRef.current;
      if (generation !== inputGenerationRef.current) throw new Error('입력 결과를 확인한 뒤 돌려주세요.');
    },
  }), []);

  const send = useCallback((input: BrowserInput): Promise<void> => {
    if (observe) return Promise.resolve();
    // Do not queue owner gestures against a viewport whose matching JPEG has not decoded yet.
    if (input.type !== 'viewport' && !dimsRef.current) {
      setInputError('화면을 다시 연결하고 있어요. 새 화면에서 다시 입력해 주세요.');
      return Promise.resolve();
    }
    const generation = inputGenerationRef.current;
    const waiting = waitingRef.current;
    if (waiting?.generation === generation && inputQueueRef.current && (mergeMove(waiting.input, input) || mergeWheel(waiting.input, input))) {
      return inputQueueRef.current;
    }
    const queued = { input, generation };
    waitingRef.current = queued;
    const pending = (inputQueueRef.current ?? Promise.resolve()).then(async () => {
      if (waitingRef.current === queued) waitingRef.current = null;
      if (generation !== inputGenerationRef.current || statusRef.current === 'ended') {
        if (input.type === 'viewport' && pendingViewportRef.current === input) pendingViewportRef.current = null;
        return;
      }
      if (statusRef.current !== 'live' || input.type !== 'viewport' && !dimsRef.current) {
        if (input.type === 'viewport') pendingViewportRef.current = null;
        else setInputError('화면을 다시 연결하고 있어요. 새 화면에서 다시 입력해 주세요.');
        return;
      }
      try {
        await client.browserInput(conversationId, input, handoff);
        // Clearing an alert resizes the viewport. Hover alone must not invalidate an upcoming click.
        if (generation === inputGenerationRef.current && input.type !== 'viewport' && !(input.type === 'mouse' && input.event === 'move')) setInputError(null);
      } catch (caught) {
        if (generation !== inputGenerationRef.current) return;
        pendingViewportRef.current = null;
        frameTokenRef.current++;
        dimsRef.current = null;
        setDims(null);
        inputGenerationRef.current++;
        abortRef.current?.abort();
        setInputError(caught instanceof Error && caught.message ? caught.message : '입력을 전달하지 못했습니다.');
        scheduleReconnect(); // Recover the revoked frame, never replay the rejected owner input.
      }
    });
    inputQueueRef.current = pending;
    return pending;
  }, [client, conversationId, scheduleReconnect, observe, handoff]);

  useEffect(() => {
    const screen = screenRef.current;
    if (observe || fixed !== false || !screen || status !== 'live' || article || hidden) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sentWidth = 0, sentHeight = 0;
    const resize = () => {
      if (!screen.clientWidth || !screen.clientHeight) return;
      const { width, height } = liveViewport(screen.clientWidth, screen.clientHeight, wide);
      clearTimeout(timer);
      if (width === sentWidth && height === sentHeight) return;
      timer = setTimeout(() => {
        if (document.visibilityState !== 'visible' || statusRef.current !== 'live') return;
        // Don't invalidate down/up or keystrokes still queued behind another request.
        if (pointerRef.current.id !== null || waitingRef.current) { resize(); return; }
        sentWidth = width; sentHeight = height;
        if (dimsRef.current?.width === width && dimsRef.current.height === height) return;
        const input = { type: 'viewport' as const, width, height };
        pendingViewportRef.current = input;
        dimsRef.current = null;
        setDims(null);
        void send(input);
      }, 60);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(screen);
    resize();
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [send, status, page?.url, article, observe, wide, fixed, hidden]);

  const pointAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const frame = dimsRef.current;
    if (!canvas || !frame) return null;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    if (pointerRef.current.id === null && !overFrame(clientX - box.left, clientY - box.top, box, frame)) return null;
    return viewportPoint(clientX, clientY, box, frame);
  };

  // One move per paint. Flush the last sample before up so short strokes and
  // quick taps cannot be reordered across animation frames or network waits.
  const flushMove = () => {
    const { frame, build } = moveGateRef.current;
    if (frame) cancelAnimationFrame(frame);
    moveGateRef.current = { frame: 0 };
    const input = build?.();
    if (input) void send(input);
  };
  const queueMove = (build: () => BrowserInput | null) => {
    const gate = moveGateRef.current;
    gate.build = build;
    if (!gate.frame) gate.frame = requestAnimationFrame(flushMove);
  };

  // A device can have both touch and a mouse. Focus whichever input is mounted.
  const focusKeyboard = () => (fieldRef.current ?? touchFieldRef.current)?.focus({ preventScroll: true });

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = pointAt(event.clientX, event.clientY);
    if (!point || statusRef.current !== 'live' || pointerRef.current.id !== null || !event.isPrimary) return;
    // The compatibility mousedown on the canvas would immediately blur the keyboard field.
    event.preventDefault();
    flushMove();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.pointerType !== 'touch') focusKeyboard();
    const last = lastClickRef.current;
    const now = performance.now();
    last.count = now - last.at < MULTI_CLICK_MS && Math.hypot(point.x - last.x, point.y - last.y) < MULTI_CLICK_SLOP_PX ? Math.min(3, last.count + 1) : 1;
    last.at = now; last.x = point.x; last.y = point.y;
    const scroll = event.pointerType === 'touch' && !dragTouch;
    pointerRef.current = {
      id: event.pointerId, scroll,
      clientX: event.clientX, clientY: event.clientY,
      downClientX: event.clientX, downClientY: event.clientY,
      lastWheelX: event.clientX, lastWheelY: event.clientY, wheelPendingX: 0, wheelPendingY: 0, moved: false,
      button: event.button, clickCount: last.count,
    };
    if (!scroll) void send({ type: 'mouse', event: 'down', ...point, button: mouseButton(event.button), clickCount: last.count as 1 | 2 | 3, modifiers: modifierBitsOf(event) });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pointer = pointerRef.current;
    if (!dimsRef.current || statusRef.current !== 'live') return;
    if (pointer.id === null && event.pointerType !== 'touch' && !event.buttons) {
      const point = pointAt(event.clientX, event.clientY);
      const modifiers = modifierBitsOf(event);
      if (point) queueMove(() => ({ type: 'mouse', event: 'move', ...point, button: 'none', modifiers }));
      return;
    }
    if (pointer.id !== event.pointerId) return;
    pointer.clientX = event.clientX; pointer.clientY = event.clientY;
    if (pointer.scroll) {
      const drift = Math.hypot(event.clientX - pointer.downClientX, event.clientY - pointer.downClientY);
      if (!pointer.moved && drift < TAP_SLOP_PX) return;
      pointer.moved = true;
      pointer.wheelPendingX += pointer.lastWheelX - event.clientX;
      pointer.wheelPendingY += pointer.lastWheelY - event.clientY;
      pointer.lastWheelX = event.clientX; pointer.lastWheelY = event.clientY;
      queueMove(() => {
        const point = pointAt(pointer.clientX, pointer.clientY);
        const box = canvasRef.current?.getBoundingClientRect(), frame = dimsRef.current;
        if (!point || !box?.width || !box.height || !frame) return null;
        const scale = Math.max(frame.width / box.width, frame.height / box.height);
        const deltaX = pointer.wheelPendingX * scale, deltaY = pointer.wheelPendingY * scale;
        pointer.wheelPendingX = pointer.wheelPendingY = 0;
        return Math.hypot(deltaX, deltaY) >= 1 ? { type: 'mouse', event: 'wheel', ...point, button: 'none', deltaX, deltaY } : null;
      });
    } else if (event.buttons !== 0) {
      pointer.moved = true;
      const modifiers = modifierBitsOf(event);
      queueMove(() => {
        const point = pointAt(pointer.clientX, pointer.clientY);
        return point && { type: 'mouse', event: 'move', ...point, button: mouseButton(pointer.button), modifiers };
      });
    }
  };

  const endPointer = (event: ReactPointerEvent<HTMLCanvasElement>, cancel: boolean) => {
    const pointer = pointerRef.current;
    if (pointer.id !== event.pointerId) return;
    flushMove();
    const point = cancel ? pointAt(pointer.clientX, pointer.clientY) : pointAt(event.clientX, event.clientY);
    pointer.id = null;
    if (!point || statusRef.current !== 'live') return;
    if (pointer.scroll) {
      if (cancel || pointer.moved) return;
      focusKeyboard();
      void send({ type: 'mouse', event: 'down', ...point, button: 'left', clickCount: 1 });
      void send({ type: 'mouse', event: 'up', ...point, button: 'left', clickCount: 1 });
    } else {
      void send({ type: 'mouse', event: 'up', ...point, button: mouseButton(pointer.button), clickCount: pointer.clickCount as 1 | 2 | 3, modifiers: modifierBitsOf(event) });
    }
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => endPointer(event, false);
  const onPointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => endPointer(event, true);

  // React registers wheel listeners as passive; preventing page scroll needs our own.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || observe) return;
    const onWheel = (event: WheelEvent) => {
      const frame = dimsRef.current;
      if (!frame || statusRef.current === 'ended') return;
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      if (!overFrame(event.clientX - box.left, event.clientY - box.top, box, frame)) return;
      const point = viewportPoint(event.clientX, event.clientY, box, frame);
      void send({ type: 'mouse', event: 'wheel', x: point.x, y: point.y, button: 'none', ...wheelDelta(event, box, frame), modifiers: modifierBitsOf(event) });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [send, observe]);

  const forwardKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const native = event.nativeEvent;
    // Some IMEs use 229 on the first keydown, before compositionstart.
    if (native.isComposing || native.keyCode === 229) return;
    const input = keyInputOf(event.key, event.code, modifierBitsOf(native), event.type === 'keydown' ? 'down' : 'up', native.keyCode);
    if (!input) return;
    event.preventDefault();
    event.stopPropagation();
    void send(input);
  };

  /** Desktop typing lands here: plain text goes out at once, the IME's committed text at compositionend. */
  const onFieldInput = (event: FormEvent<HTMLTextAreaElement>) => {
    if (touch || (event.nativeEvent as InputEvent).isComposing) return;
    const field = event.currentTarget;
    if (compositionGuardRef.current) {
      field.value = '';
      compositionGuardRef.current = false;
      return;
    }
    const text = field.value.slice(0, 2000);
    if (!text) return;
    field.value = '';
    void send({ type: 'text', text });
  };

  const onCompositionEnd = (event: CompositionEvent<HTMLTextAreaElement>) => {
    if (touch) return;
    const field = event.currentTarget;
    const text = (event.data || field.value).slice(0, 2000);
    field.value = '';
    compositionGuardRef.current = true;
    setTimeout(() => { compositionGuardRef.current = false; }, 0);
    if (text) void send({ type: 'text', text });
  };

  const onFieldPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (touch) return; // the visible field holds the paste until 보내기
    const text = event.clipboardData.getData('text/plain').slice(0, 2000);
    if (!text) return;
    event.preventDefault();
    void send({ type: 'text', text });
  };

  const submitTouchText = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = touchFieldRef.current;
    const text = field?.value.slice(0, 2000) ?? '';
    if (!field || !text || statusRef.current !== 'live' || !dimsRef.current) return;
    field.value = '';
    void send({ type: 'text', text });
  };

  const openWindow = () => {
    const generation = inputGenerationRef.current;
    void client.browserWindow(conversationId).then(() => {
      if (generation === inputGenerationRef.current) setInputError(null);
    }, (caught: unknown) => {
      if (generation === inputGenerationRef.current) setInputError(caught instanceof Error && caught.message ? caught.message : 'Mac에서 창을 열지 못했습니다.');
    });
  };

  const ready = status === 'live' && dims !== null;
  const displayStatus = status === 'live' && !ready && !article ? 'connecting' : status;
  const busy = displayStatus === 'connecting' || displayStatus === 'reconnecting';
  const label = pageOrigin || page?.title || (status === 'ended' ? '세션 종료' : '연결 중…');
  const statusText = { connecting: '연결 중', live: '연결됨', reconnecting: '재연결 중…', ended: '세션 종료' }[displayStatus];

  const tools = <>
      {preview && <span className="preview-links"><button type="button" disabled={preview.busy} onClick={preview.close}>보기 종료</button></span>}
      {!observe && <>
      {!compact && !preview && !handoff && (article || !automatic) && <button type="button" className="browser-live__mac" onClick={() => setAutomatic(!automatic)}>
        {automatic ? '원본 보기' : '자동 보기'}
      </button>}
      {!article && fixed === false && <button type="button" className="browser-live__icon" aria-label="넓은 화면" title={wide ? '화면 폭에 맞추기' : '넓은 화면으로 보기'} aria-pressed={wide} disabled={!ready} onClick={() => setWide(v => !v)}><MoveHorizontal size={15}/></button>}
      {logins.button}
      {!article && !handoff && !compact && <button type="button" className="browser-live__icon" aria-label="요소 선택" title="요소 선택" aria-pressed={inspecting} disabled={!ready}
        onClick={()=>setPicking(v=>!v)}><MousePointerSquareDashed size={16}/></button>}
      {!preview && !nativeWindow && <button type="button" className="browser-live__icon" aria-label="Mac 창으로 열기" title="Mac 창으로 열기" disabled={status === 'ended'} onClick={openWindow}>
        <Monitor size={15} aria-hidden="true"/>
      </button>}
      </>}
    </>;
  const controls = <header className="browser-live__bar" data-address={addressBar ? true : undefined}>
      <span className="browser-live__state" data-state={displayStatus} title={statusText} aria-label={statusText} role="img"/>
      {!addressBar && <span className="browser-live__url" title={page?.url ?? undefined}>{preview ? `포트 ${preview.port}` : label}</span>}
      {!observe && !article && !hidden && <>
      <button type="button" className="browser-live__icon" aria-label="뒤로" title="뒤로" disabled={!ready} onClick={() => void send({ type: 'navigate', action: 'back' })}><ArrowLeft size={15}/></button>
      <button type="button" className="browser-live__icon" aria-label="앞으로" title="앞으로" disabled={!ready} onClick={() => void send({ type: 'navigate', action: 'forward' })}><ArrowRight size={15}/></button>
      <button type="button" className="browser-live__icon" aria-label="새로고침" title="새로고침" disabled={!ready} onClick={() => void send({ type: 'navigate', action: 'reload' })}><RotateCw size={15}/></button>
      </>}
      {addressBar}
      {!hidden && (addressBar ? <BrowserTools active={inspecting || wide}>{tools}</BrowserTools> : tools)}
    </header>;
  return <div className="browser-live" hidden={hidden} data-compact={compact || undefined} data-touch={touch || undefined}>
    {!onInspectEnd && (toolbar ? createPortal(controls, toolbar) : controls)}
    {logins.panel}
    {article && <article key={article.url} className="browser-article" aria-label="읽기 전용 본문" tabIndex={0}>
      {article.blocks.map(({ tag, text }, index) => {
        const Tag = tag === 'li' ? 'p' : tag;
        return <Tag key={index}>{tag === 'li' ? '• ' : ''}{text}</Tag>;
      })}
    </article>}
    <div ref={screenRef} hidden={!!article} className="browser-live__screen" aria-busy={busy || undefined} onKeyDown={forwardKey} onKeyUp={forwardKey}>
      <canvas ref={canvasRef} role="img" aria-label={observe ? label + ' — 보기 전용' : `${label} — 클릭해 조작할 수 있습니다`}
        {...(!observe && { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel })}
        onContextMenu={event => event.preventDefault()}/>
      {inspecting && ready && dims && !hidden && !article && <BrowserInspector conversationId={conversationId}
        key={JSON.stringify([conversationId,pageUrl,dims.width,dims.height])} frame={dims} pointAt={pointAt} close={closeInspector}/>}
      {observe && dims && <AgentCursor gesture={gesture} {...dims}/>}
      {(!dims || status === 'ended') && <div className="browser-live__placeholder">
        {status === 'ended' ? endReason || '브라우저 세션이 종료되었습니다.' : busy ? '화면을 연결하는 중…' : ''}
      </div>}
      {/* Stay focused but read-only during a live resize. Never stage text for a later frame. */}
      {!observe && !inspecting && !touch && <textarea ref={fieldRef} className="browser-live__field" aria-label="브라우저에 입력" rows={1} maxLength={2000}
        disabled={status !== 'live'} readOnly={!ready} tabIndex={ready ? 0 : -1}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        onInput={onFieldInput} onCompositionEnd={onCompositionEnd} onPaste={onFieldPaste}/>}
    </div>
    {!observe && !inspecting && touch && !article && <form className="browser-live__type" onSubmit={submitTouchText}>
      {/* Keep this local draft focused across keyboard resizing and renderer reconnection; sending still needs ready pixels. */}
      <button type="button" className="browser-live__icon" aria-label="직접 드래그" title="직접 드래그" aria-pressed={dragTouch} onClick={() => setDragTouch(value => !value)}>
        <Hand size={16}/>
      </button>
      <Input ref={touchFieldRef} aria-label="브라우저에 입력할 내용" placeholder={dragTouch ? '드래그 모드' : '선택한 곳에 입력됩니다'} maxLength={2000} disabled={status === 'ended'}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}/>
      <button type="button" className="browser-live__icon" aria-label="Enter" title="Enter" disabled={!ready}
        onClick={() => void send({ type: 'key', event: 'down', key: 'Enter', code: 'Enter' }).then(() => send({ type: 'key', event: 'up', key: 'Enter', code: 'Enter' }))}><CornerDownLeft size={15}/></button>
      <Button type="submit" size="icon" aria-label="글자 보내기" title="글자 보내기" className="rounded-pill" disabled={!ready}><Send/></Button>
    </form>}
    {inputError && <InlineError>{inputError}</InlineError>}
  </div>;
}
