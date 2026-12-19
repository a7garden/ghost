import { BROWSER_STREAM, browserRecord, articleDelta, type BrowserArticle, BrowserLoginFill, BrowserLoginSave, validate } from "@ghost/contract";
import type { Core } from "../core/core.ts";
import { matchesToolPatterns } from "@ghost/contract";
import { newId } from "../core/ids.ts";
import { requireHandoffScope } from "../tools/shared.ts";
import { startHandoff } from "../plugins/handoff.ts";
import { agentActivity } from "./agent-activity.ts";
import { previewUrl } from "../integrations/browser-preview.ts";
import { isPoint } from "../integrations/browser-inspect.ts";
import { screenOffer } from "../integrations/browser-video.ts";
import { assertFetchableUrl } from "../integrations/netguard.ts";
import { CommandError, invalid, notFound } from "../core/errors.ts";
import type { LoginShelf } from "../integrations/login-shelf.ts";
import type { BrowserLiveEvent, BrowserLiveInput, BrowserPort, ReachPort } from "../integrations/ports.ts";

const MAX_BODY = 16 * 1024;
/** Exact owner-input grammar; no arbitrary CDP commands or evaluation. */
export function parseInput(value: unknown): BrowserLiveInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("invalid browser input");
  const a = value as Record<string, unknown>;
  const only = (...keys: string[]) => { if (Object.keys(a).some((key) => !keys.includes(key))) throw invalid("invalid browser input"); };
  const number = (v: unknown, min: number, max: number, integer = false) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v));
  const optional = (key: string, min: number, max: number, integer = false) => a[key] === undefined || number(a[key], min, max, integer);
  switch (a.type) {
    case "mouse":
      only("type", "event", "x", "y", "button", "clickCount", "deltaX", "deltaY", "modifiers");
      if (!["down", "up", "move", "wheel"].includes(String(a.event)) || !number(a.x, 0, 1_000_000) || !number(a.y, 0, 1_000_000) || (a.button !== undefined && !["left", "middle", "right", "none"].includes(String(a.button))) || !optional("clickCount", 1, 3, true) || !optional("deltaX", -10000, 10000) || !optional("deltaY", -10000, 10000) || !optional("modifiers", 0, 15, true)) throw invalid("invalid mouse input");
      return a as BrowserLiveInput;
    case "key": {
      only("type", "event", "key", "code", "text", "keyCode", "modifiers");
      const key = (v: unknown, min: number) => typeof v === "string" && v.length >= min && v.length <= 32 && (/^[A-Za-z0-9 _+\-]*$/.test(v) || (Array.from(v).length === 1 && !/[\p{Cc}\p{Cs}]/u.test(v)));
      if (!["down", "up"].includes(String(a.event)) || !key(a.key, 1) || !key(a.code, 0) || (a.text !== undefined && (typeof a.text !== "string" || Array.from(a.text).length < 1 || Array.from(a.text).length > 8 || /[\p{Cc}\p{Cs}]/u.test(a.text))) || !optional("keyCode", 0, 255, true) || !optional("modifiers", 0, 15, true)) throw invalid("invalid keyboard input");
      return a as BrowserLiveInput;
    }
    case "text":
      only("type", "text");
      if (typeof a.text !== "string" || !a.text.length || a.text.length > 2000 || a.text.includes("\0")) throw invalid("text must be 1–2000 characters");
      return { type: "text", text: a.text };
    case "viewport":
      only("type", "width", "height");
      if (!number(a.width, 320, 2560, true) || !number(a.height, 240, 1600, true)) throw invalid("invalid viewport size");
      return { type: "viewport", width: a.width as number, height: a.height as number };
    case "navigate":
      only("type", "action");
      if (a.action !== "back" && a.action !== "forward" && a.action !== "reload") throw invalid("invalid navigation");
      return { type: "navigate", action: a.action };
    default: throw invalid("invalid browser input");
  }
}
async function body(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw invalid("missing browser input");
  const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > MAX_BODY) { await reader.cancel(); throw invalid("browser request body is too large"); } chunks.push(next.value); } }
  finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw invalid("invalid browser JSON body"); }
}
/** Authentication is enforced by server.ts, including for paired owner-equivalent devices. */
export async function serveBrowser(request: Request, url: URL, core: Core, browser: BrowserPort | null, isAuthorized?: () => boolean, logins: LoginShelf | null = null, localOwner = false, reach?: ReachPort | null): Promise<Response> {
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });
  try {
    const watch = /^\/api\/browser\/sessions\/([a-zA-Z0-9_-]{1,128})\/activity$/.exec(url.pathname);
    if (watch && request.method === "GET")
      return agentActivity(request, core, watch[1]!, !!browser?.sessions().some(s => s.conversationId === watch[1]), isAuthorized);
    if (!browser) throw new CommandError("unavailable", "the browser is not configured");
    if (url.pathname === "/api/browser/panel/state" && request.method === "POST") {
      if (!localOwner || !isAuthorized?.()) throw new CommandError("forbidden", "Mac 앱에서만 브라우저를 연결할 수 있습니다.");
      const input = await body(request);
      if (!input || typeof input !== "object" || !("panel" in input) || typeof input.panel !== "string" ||
          ("ready" in input && typeof input.ready !== "string")) throw invalid("Invalid panel");
      if (!browser.panelState) throw new CommandError("unavailable", "내장 브라우저에 연결할 수 없습니다.");
      return json(browser.panelState(input.panel, "ready" in input ? input.ready as string : undefined));
    }
    const open = /^\/api\/browser\/sessions\/([^/]{1,128})\/(open|select|search|inspect|previous)$/.exec(url.pathname);
    if (open && request.method === "POST") {
      const conversationId = decodeURIComponent(open[1]!);
      const input = await body(request);
      if (!input || typeof input !== "object") throw invalid("URL required");
      const ghostId = core.ledger.defaultGhost()?.id;
      if (!ghostId) throw notFound("Ghost not found");
      const authorize = () => {
        const ghost = core.ledger.ghost(ghostId);
        const chat = core.ledger.findConversation(conversationId);
        const allowed = chat?.kind === "direct" && chat.ghostId === ghostId &&
          (!chat.scopeId || core.ledger.scope(chat.scopeId).state === "active");
        if (!allowed || ghost.state !== "active" || !matchesToolPatterns(ghost.tools, "browser_open") || (isAuthorized && !isAuthorized()))
          throw new CommandError("forbidden", "이 대화에서는 브라우저를 열 수 없습니다.");
        if (core.ledger.pendingDecisions().some(d => d.conversationId === conversationId && d.proposal?.browserHandoff))
          throw new CommandError("conflict", "직접 조작을 마친 뒤 이동하세요.");
      };
      authorize();
      if (open[2] === "previous") {
        if (!localOwner) throw new CommandError("forbidden","이전 탭은 Mac에서만 확인할 수 있습니다.");
        return json({ tabs: browser.previousTabs?.({ghostId,conversationId}) ?? [] });
      }
      if (open[2] === "inspect") {
        if (!browser.inspect || !isPoint(input)) throw invalid("화면 좌표를 확인해 주세요.");
        const {x,y,width,height} = input;
        const check = () => {
          authorize();
          if (!matchesToolPatterns(core.ledger.ghost(ghostId).tools, "browser_snapshot"))
            throw new CommandError("forbidden","브라우저 요소를 확인할 권한이 없습니다.");
        };
        check();
        return json(await browser.inspect({ghostId, conversationId}, {x,y,width,height}, check));
      }
      if (open[2] === "search") {
        if (!reach) throw new CommandError("unavailable", "Host에 웹 검색이 설정되지 않았습니다.");
        const query = "query" in input && typeof input.query === "string" ? input.query.trim() : "";
        if (!query || query.length > 500 || /[\x00-\x1f]/.test(query) || query.startsWith("-")) throw invalid("검색어를 확인해 주세요.");
        const check = () => {
          authorize();
          if (!matchesToolPatterns(core.ledger.ghost(ghostId).tools, "web_search"))
            throw new CommandError("forbidden", "웹 검색 권한이 없습니다.");
        };
        check();
        const result = await reach.search(query, 8);
        check();
        if (!result.ok) throw new CommandError("unavailable", "웹 검색에 실패했습니다.");
        return json(result.items.flatMap(({ url, title, text }) => {
          if (!url || url.length > 4096 || !URL.canParse(url)) return [];
          const link = new URL(url);
          if (!/^https?:$/.test(link.protocol) || link.username || link.password) return [];
          return [{ url: link.href, title: title?.slice(0, 180) || link.hostname, snippet: text?.slice(0, 240) ?? "" }];
        }).slice(0, 8));
      }
      const embedded = "embedded" in input ? input.embedded : undefined;
      if (embedded !== undefined && (!localOwner || typeof embedded !== "string" || !/^[a-f0-9-]{36}$/.test(embedded)))
        throw new CommandError("forbidden", "Mac 앱에서만 브라우저를 연결할 수 있습니다.");
      const tab = "tab" in input ? input.tab : undefined;
      if ((embedded !== undefined || open[2] === "select") && (typeof embedded !== "string" || typeof tab !== "string" || !/^[a-f0-9-]{36}$/.test(tab))) throw invalid("Invalid panel tab");
      const nativeWindow = "nativeWindow" in input && input.nativeWindow === true;
      if (nativeWindow && (!localOwner || embedded !== undefined || open[2] !== "open"))
        throw new CommandError("forbidden", "독립 창은 Mac에서만 열 수 있습니다.");
      const openDevTools = nativeWindow && "openDevTools" in input && input.openDevTools === true;
      const resumeCookies = "resumeCookies" in input && input.resumeCookies === true;
      if (resumeCookies && (!localOwner || open[2] !== "open" || (!nativeWindow && !embedded)))
        throw new CommandError("forbidden", "세션 쿠키는 Mac 브라우저에서만 이어 쓸 수 있습니다.");
      const options = {authorize, nativeWindow, openDevTools, resumeCookies, ...(typeof embedded === "string" && typeof tab === "string" ? {embedded,embeddedTab:tab} : {})};
      if (open[2] === "select") {
        await browser.run({ ghostId, conversationId }, ["tab", "list"], options);
        return json({ok:true});
      }
      if (!("url" in input) || typeof input.url !== "string") throw invalid("URL required");
      const preview = previewUrl(browser, input.url);
      if (!preview && /^http:\/\/(localhost|127\.0\.0\.1):\d+(?:[/?#]|$)/i.test(input.url))
        throw new CommandError("forbidden", "개발 서버에는 Ghost Host와 62062를 제외한 1024–65535 포트를 사용해 주세요.");
      const target = preview ?? await assertFetchableUrl(input.url, "url");
      const result = await browser.run({ ghostId, conversationId }, ["open", target.href], options);
      if (!result.ok) throw new CommandError("unavailable", "페이지를 열 수 없습니다.");
      return json({ ok: true });
    }
    const sessions = browser.sessions();
    if (url.pathname === "/api/browser/sessions" && request.method === "GET") {
      const pending = core.ledger.pendingDecisions();
      return json({ previewPorts: browser.previewPorts?.() ?? [], sessions: sessions.map(s => {
        const handoffDecisionId = pending.find(d => d.conversationId === s.conversationId && d.kind === "question" && d.proposal?.browserHandoff)?.id ?? null;
        const takeover = !handoffDecisionId && browser.takeoverTicket?.(s);
        return { ...s, handoffDecisionId, ...(takeover ? { takeover } : {}) };
      }) });
    }
    const match = /^\/api\/browser\/sessions\/([^/]{1,128})\/(live|video|input|window|login|fill|login\/shade|preview|takeover)$/.exec(url.pathname);
    if (!match) throw notFound("browser route not found");
    let id: string; try { id = decodeURIComponent(match[1]!); } catch { throw invalid("invalid conversation id"); }
    const session = sessions.find((s) => s.conversationId === id);
    if (!session) throw notFound("browser session not found");
    if (match[2] === "takeover" && request.method === "POST") {
      const input = await body(request);
      const authorize = () => {
        if (isAuthorized && !isAuthorized() || session.previewPort || requireHandoffScope(core, id).ghost.id !== session.ghostId)
          throw new CommandError("forbidden", "이 브라우저를 넘겨받을 수 없어요.");
      };
      authorize();
      if (!input || typeof input !== "object" || !("ticket" in input) || typeof input.ticket !== "string" ||
          browser.takeoverTicket?.(session) !== input.ticket ||
          core.ledger.pendingDecisions().some(d => d.conversationId === id && d.proposal?.browserHandoff))
        throw new CommandError("conflict", "브라우저가 바뀌었어요. 현재 화면을 확인해 주세요.");
      // Never persist the owner's address, title or page content in this question.
      const decisionId = await startHandoff(core, browser, session, newId(), null,
        "Ghost의 브라우저 조작을 멈췄어요. 직접 조작을 마치면 같은 화면에서 돌려주세요.", authorize);
      return json({ decisionId }, 201);
    }
    if (match[2] === "preview" && request.method === "DELETE" && session.previewPort) {
      await browser.close(session, () => {
        if (isAuthorized && !isAuthorized()) throw new CommandError("forbidden", "기기 연결이 끊겼습니다.");
        if (!browser.sessions().some(s => s.conversationId === id && s.previewPort === session.previewPort) ||
            core.ledger.pendingDecisions().some(d => d.conversationId === id && (d.proposal?.browserHandoff || d.kind === "approve_effect")))
          throw new CommandError("conflict", "현재 작업을 마친 뒤 개발 서버 보기를 닫아 주세요.");
      });
      return json({ ok: true });
    }
    if (match[2] === "video" && request.method === "POST") {
      const input = await body(request);
      if (!browser.video || !input || typeof input !== "object" || !("offer" in input) || !screenOffer(input.offer)) throw invalid("Invalid video offer");
      if (isAuthorized && !isAuthorized()) throw new CommandError("forbidden", "Browser access expired");
      const abort = new AbortController();
      let stop: (() => void) | undefined, timer: NodeJS.Timeout | undefined;
      let stream: ReadableStreamDefaultController<Uint8Array>;
      const encoder = new TextEncoder();
      const close = () => {
        if (abort.signal.aborted) return;
        abort.abort(); stop?.(); clearInterval(timer);
        request.signal.removeEventListener("abort", close);
        try { stream.close(); } catch { /* viewer cancelled */ }
      };
      const response = new ReadableStream<Uint8Array>({ start(c) { stream = c; }, cancel: close });
      const send = (event: object) => {
        if (!abort.signal.aborted) stream.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) close();
      try {
        const video = await browser.video(input.offer, abort.signal, close);
        if (abort.signal.aborted || isAuthorized && !isAuthorized()) throw new CommandError("forbidden", "Browser access expired");
        send({ type: "answer", sdp: video.answer });
        let size = "";
        stop = await browser.live(session, { maxFps: 30 }, event => {
          if (abort.signal.aborted || isAuthorized && !isAuthorized() || event.type === "end") return close();
          if (event.type === "page") send(event);
          if (event.type !== "frame") return;
          const next = event.width + ":" + event.height;
          if (size && size !== next) return close(); // renegotiate only after a verified new viewport
          if (!size) send({ type: "size", width: event.width, height: event.height });
          size = next;
          video.frame(event.data);
        });
        if (abort.signal.aborted) stop();
        else timer = setInterval(() => {
          if (isAuthorized && !isAuthorized() || (stream.desiredSize ?? 0) < -8) close();
          else send({ type: "heartbeat" });
        }, 2000).unref();
      } catch (error) { close(); throw error; }
      return new Response(response, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store, no-transform" } });
    }
    if (match[2] === "live" && request.method === "GET") {
      const raw = url.searchParams.get("fps") ?? "8";
      if (!/^(?:[1-9]|[12][0-9]|30)$/.test(raw)) throw invalid("fps must be 1–30");
      const binary = request.headers.get("accept") === BROWSER_STREAM;
      let stop: (() => void) | undefined; let closed = false;
      let controller: ReadableStreamDefaultController<Uint8Array>;
      let pendingFrame: BrowserLiveEvent | undefined, pendingPage: BrowserLiveEvent | undefined;
      const encoder = new TextEncoder();
      let baseline: BrowserArticle | undefined;
      const write = (event: BrowserLiveEvent) => {
        // Compute deltas after backpressure coalescing, never against a dropped frame.
        const wire = event.type === "mirror" ? articleDelta(baseline, event) : event;
        if (binary) {
          controller.enqueue(wire.type === "frame"
            ? browserRecord(Buffer.from(wire.data, "base64"), wire.width, wire.height)
            : browserRecord(encoder.encode(JSON.stringify(wire))));
        } else controller.enqueue(encoder.encode(JSON.stringify(wire) + "\n"));
        if (event.type === "mirror") baseline = event;
        else if (event.type !== "page" || event.url !== baseline?.url) baseline = undefined;
      };
      const close = () => {
        if (closed) return;
        closed = true; stop?.(); pendingFrame = pendingPage = undefined;
        request.signal.removeEventListener("abort", close); controller.close();
      };
      const stream = new ReadableStream<Uint8Array>({
        start(value) { controller = value; },
        pull() {
          if (closed) return;
          if (isAuthorized && !isAuthorized()) { close(); return; }
          if (pendingPage) { write(pendingPage); pendingPage = undefined; }
          else if (pendingFrame) { write(pendingFrame); pendingFrame = undefined; }
        },
        cancel() {
          closed = true; stop?.(); pendingFrame = pendingPage = undefined;
          request.signal.removeEventListener("abort", close);
        },
      });
      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) close();
      try {
        if (!closed) stop = await browser.live(session, { maxFps: Number(raw), mirror: url.searchParams.get("mirror") === "1" }, (event) => {
          if (closed) return;
          if (isAuthorized && !isAuthorized()) { close(); return; }
          if (event.type === "end" && (event.reason === "engine_changed" || event.reason === "renderer_changed")) { close(); return; }
          if (event.type === "end") { write(event); close(); return; }
          if (event.type === "page" && pendingFrame?.type === "mirror" && pendingFrame.url !== event.url) pendingFrame = undefined;
          if ((controller.desiredSize ?? 0) > 0) write(event);
          else if (event.type === "frame" || event.type === "mirror") pendingFrame = event;
          else pendingPage = event;
        });
        if (closed) stop?.();
      } catch (error) { close(); throw error; }
      return new Response(stream, { headers: { "content-type": binary ? BROWSER_STREAM : "application/x-ndjson", "cache-control": "no-store, no-transform", "vary": "Accept" } });
    }
    if (match[2] === "input" && request.method === "POST") {
      const epoch = browser.ownerEpoch(session);
      const input = parseInput(await body(request));
      if (isAuthorized && !isAuthorized()) throw new CommandError("forbidden", "기기 연결이 끊겼어요.");
      const transfer = url.searchParams.get("handoff");
      if (transfer !== null) {
        const decision = core.ledger.findDecision(transfer);
        if (decision?.state !== "pending" || decision.conversationId !== id || !decision.proposal?.browserHandoff)
          throw new CommandError("conflict", "이미 돌려준 브라우저예요.");
      }
      await browser.input(session, input, epoch);
      return json({ ok: true });
    }
    const authorizeLogin = () => {
      if (session.previewPort || isAuthorized && !isAuthorized()) throw new CommandError("forbidden","이 화면에서는 저장된 로그인을 사용할 수 없어요.");
    };
    if (["login","fill","login/shade"].includes(match[2]!)) authorizeLogin();
    if (match[2] === "login" && request.method === "POST") {
      if (!logins) throw new CommandError("unavailable","the login shelf is not available");
      const input = await body(request);
      if (!validate(BrowserLoginSave,input)) throw invalid("로그인 정보를 확인해 주세요.");
      return json(await logins.save(session,input,authorizeLogin),201);
    }
    if (match[2] === "login" && request.method === "GET") {
      if (!logins) throw new CommandError("unavailable", "the login shelf is not available");
      const pending = core.ledger.pendingDecisions().find((d) => d.conversationId === id && d.kind === "question" && d.proposal?.browserHandoff);
      return json(await logins.shelf(session, pending?.createdAt ?? null));
    }
    if (match[2] === "fill" && request.method === "POST") {
      if (!logins) throw new CommandError("unavailable", "the login shelf is not available");
      const input = await body(request);
      if (!validate(BrowserLoginFill, input)) throw invalid("invalid login fill");
      await logins.fill(session, input, authorizeLogin); return json({ ok: true });
    }
    if (match[2] === "login/shade" && request.method === "POST") {
      if (!logins) throw new CommandError("unavailable", "the login shelf is not available");
      const input = await body(request);
      if (!input || typeof input !== "object" || !("shadeItemId" in input) || typeof input.shadeItemId !== "string" || Object.keys(input).length !== 1) throw invalid("invalid Shade login");
      return json(await logins.importShade(session, input.shadeItemId), 201);
    }
    if (match[2] === "window" && request.method === "POST") {
      await browser.handoff(session, null); return json({ ok: true });
    }
    throw notFound("browser route not found");
  } catch (error) {
    if (error instanceof CommandError) return json({ ok: false, error: { code: error.code, message: error.message } }, { invalid: 400, forbidden: 403, not_found: 404, conflict: 409, unavailable: 503, internal: 500 }[error.code]);
    return json({ ok: false, error: { code: "internal", message: "browser request failed" } }, 500);
  }
}
