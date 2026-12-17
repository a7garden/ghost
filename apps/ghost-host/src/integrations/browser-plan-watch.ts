import { randomUUID } from "node:crypto";
import { CommandError } from "../core/errors.ts";
import { NoEffect } from "../core/effects.ts";
import type { BrowserCdp } from "./browser-cdp.ts";
import type { TextWatch } from "./browser-plan.ts";

// No page globals, input values, or model-supplied strings. CDP holds this
// object only in the selected top-frame isolated world. A wake is a nonce,
// never page data. Keep one outstanding wake even on a streaming document.
const subscribe = `function (binding, nonce, url) {
  if (document.visibilityState !== "visible" || location.href !== url) return null;
  const send = globalThis[binding];
  let closed = false, armed = false, timer = 0, last = -Infinity;
  const wake = () => {
    timer = 0;
    if (closed || !armed) return;
    last = performance.now();
    armed = false;
    send(nonce);
  };
  const observer = new MutationObserver(() => {
    if (!armed || timer) return;
    const delay = 24 - (performance.now() - last);
    if (delay > 0) timer = setTimeout(wake, Math.ceil(delay));
    else wake();
  });
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearTimeout(expire);
    observer.disconnect();
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("pagehide", hide);
  };
  const hide = () => { close(); send(nonce); };
  const expire = setTimeout(close, 15000);
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("pagehide", hide);
  observer.observe(document, { subtree:true, childList:true, characterData:true, attributes:true });
  return { close, read() {
    if (closed || document.visibilityState !== "visible" || location.href !== url) return null;
    clearTimeout(timer); timer = 0;
    armed = true;
    const body = document.body;
    const text = body && body.checkVisibility({ visibilityProperty: true }) ? body.innerText : "";
    return text.length <= 48000 ? text : null;
  } };
}`;

interface WatchTarget {
  sessionId: string;
  executionContextId: number;
  binding: string;
  url: string;
  current(): boolean;
}

export async function watchDocument(cdp: BrowserCdp, target: WatchTarget, watch: TextWatch) {
  const { sessionId, executionContextId, binding, url } = target;
  // A valid JSON scalar is ignored by the login metadata listener.
  const nonce = JSON.stringify(randomUUID());
  let wake = Promise.withResolvers<void>();
  let changed = false;
  const interrupt = () => { changed = true; wake.resolve(); };
  const check = () => {
    if (changed || watch.signal.aborted || !target.current())
      throw new NoEffect("Observation interrupted; check browser control and take a fresh snapshot");
    watch.authorize();
  };
  const off = cdp.onEvent(event => {
    if (!target.current()) return interrupt();
    if (event.method === "Runtime.bindingCalled" && event.sessionId === sessionId &&
        event.params.executionContextId === executionContextId &&
        event.params.name === binding && event.params.payload === nonce) wake.resolve();
  });
  const disconnected = cdp.onDisconnect(interrupt);
  watch.signal.addEventListener("abort", interrupt, { once: true });
  let objectId: string | undefined;
  try {
    check();
    const handle = await cdp.request("Runtime.callFunctionOn", {
      executionContextId, functionDeclaration: subscribe, objectGroup: nonce,
      arguments: [binding, nonce, url].map(value => ({ value })),
    }, sessionId);
    const remote = handle.result;
    if (handle.exceptionDetails || !remote || typeof remote !== "object" ||
        !("objectId" in remote) || typeof remote.objectId !== "string")
      throw new NoEffect("Use one visible page for a browser read plan");
    objectId = remote.objectId;
    for (;;) {
      check();
      // Arm before sending the read: a mutation between Chrome's sample and
      // the Host decision must still wake this iteration.
      wake = Promise.withResolvers<void>();
      const response = await cdp.request("Runtime.callFunctionOn", {
        objectId, functionDeclaration: "function () { return this.read(); }", returnByValue: true,
      }, sessionId);
      check();
      const data = response.result;
      if (response.exceptionDetails || !data || typeof data !== "object" ||
          !("value" in data) || typeof data.value !== "string" || data.value.length > 48000)
        throw new CommandError("unavailable", "Page hidden, changed or too large for a read plan; inspect it again");
      const next = watch.sample(data.value);
      if (!("wait" in next)) return next;
      const timer = setTimeout(wake.resolve, Math.ceil(next.wait));
      try { await wake.promise; } finally { clearTimeout(timer); }
    }
  } finally {
    off();
    disconnected();
    watch.signal.removeEventListener("abort", interrupt);
    // Best effort on detach. The in-page expiry also covers a lost connection.
    if (objectId) void cdp.request("Runtime.callFunctionOn", {
      objectId, functionDeclaration: "function () { this.close(); }",
    }, sessionId).catch(() => {});
    void cdp.request("Runtime.releaseObjectGroup", { objectGroup: nonce }, sessionId).catch(() => {});
  }
}
