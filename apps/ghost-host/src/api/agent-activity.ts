import type { AgentActivity } from "@ghost/contract";
import type { Core } from "../core/core.ts";
import { watchAgent } from "../core/agent-activity.ts";
import { CommandError, notFound } from "../core/errors.ts";

export function agentActivity(request: Request, core: Core, id: string, browser: boolean, authorized?: () => boolean) {
  if (authorized && !authorized()) throw new CommandError("forbidden", "기기 연결이 끊겼습니다.");
  const chat = core.ledger.findConversation(id);
  if (!chat) throw notFound("대화를 찾을 수 없습니다.");
  const encoder = new TextEncoder();
  let timer: NodeJS.Timeout | undefined, done = false;
  let stop: (() => void) | undefined;
  let output: ReadableStreamDefaultController<Uint8Array>;
  const close = () => {
    if (!done) {
      done = true;
      clearInterval(timer);
      stop?.();
      request.signal.removeEventListener("abort", close);
      output.close();
    }
  };
  const send = (event?: AgentActivity) => {
    if (done) return;
    try {
      // A slow consumer reconnects rather than accumulating window images.
      if ((authorized && !authorized()) || (output.desiredSize ?? 0) <= 0) return close();
      output.enqueue(encoder.encode((event ? JSON.stringify(event) : "") + "\n"));
    } catch { close(); }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
      if (request.signal.aborted) return close();
      stop = watchAgent(core, id, send);
      request.signal.addEventListener("abort", close, { once: true });
      timer = setInterval(send, 15_000).unref();
      send({ source: "connected", browser });
    },
    cancel() {
      done = true;
      clearInterval(timer);
      stop?.();
      request.signal.removeEventListener("abort", close);
    },
  }, { highWaterMark: 4 });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
