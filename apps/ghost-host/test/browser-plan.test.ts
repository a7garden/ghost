import { expect, test } from "bun:test";
import { compileReadPlan, type ReadPlan, type ReadPlanRequest } from "../src/integrations/browser-plan.ts";
import { AgentBrowser } from "../src/integrations/browser.ts";
import { tempDir } from "./support.ts";

test("read plans require later transitions; a stale banner or a brief match does not finish them", () => {
  const compile = compileReadPlan({
    steps: [{ all: ["Export", "Preparing"] }, { all: ["File"], any: ["Ready", "Archived"] }],
    stop_on: ["Failed", "Cancelled"], timeout_ms: 800, confirm_ms: 100,
  });
  const run = compile(0);
  expect(run("Export Preparing File Ready", 10)).toEqual({ wait: 790 });
  expect(run("File Ready", 140)).toEqual({ wait: 660 });
  expect(run("File", 150)).toEqual({ wait: 650 });
  expect(run("File Ready", 200)).toEqual({ wait: 100 });
  expect(run("File", 250)).toEqual({ wait: 550 });
  expect(run("File Ready", 320)).toEqual({ wait: 100 });
  expect(run("File Archived", 380)).toEqual({ wait: 100 });
  expect(run("File Archived", 480)).toEqual({ status: "matched", completed: 2, choices: { 2: 2 } });
  const another = compile(1000);
  expect(another("Export Preparing", 1000)).toHaveProperty("wait");
  expect(another("File Ready Cancelled", 1001)).toEqual({ status: "stopped", completed: 1, stop: 2 });
  expect(compile(0)("Export Preparing", 800)).toEqual({ status: "timeout", completed: 0 });
});

test("only bounded literal tests compile; no action, selector, regex or empty step", () => {
  for (const plan of [
    { steps: [] }, { steps: [{}] }, { steps: [{ all: [""] }] }, { steps: [{ any: ["OK"], click: true }] },
    { steps: [{ any: ["Ready"] }], timeout_ms: 12001 }, { steps: [{ all: ["OK"] }], timeout_ms: 100, confirm_ms: 100 },
    { steps: [{ all: Array(128).fill("X") }], stop_on: ["Y"] },
  ]) expect(() => compileReadPlan(plan)).toThrow();
  const read = compileReadPlan({ steps: [{ any: [".*", "--help"] }] })(0);
  expect(read("sample", 0)).toHaveProperty("wait");
  expect(read("--help", 5)).toEqual({ status: "matched", completed: 1, choices: { 1: 2 } });
});

const chromiumTest = process.env.GHOST_TEST_AGENT_BROWSER ? test : test.skip;

chromiumTest("Chromium: only internal new-tab surfaces are ignored, never a second site tab", async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () =>
    new Response('<!doctype html><a href="/second" target="_blank">Ready</a>', { headers: { "Content-Type": "text/html" } }) });
  const browser = new AgentBrowser({ executable: process.env.GHOST_TEST_AGENT_BROWSER!, chrome: process.env.GHOST_TEST_CHROME,
    previewPorts: [server.port!] }, tempDir(), () => {});
  const ref = { ghostId: "smoke", conversationId: "targets" };
  const authorize = () => {};
  const verify = () => browser.verifyText(ref, { authorize, origin: server.url.origin,
    program: compileReadPlan({ steps: [{ all: ["Ready"] }] }) });
  try {
    await browser.run(ref, ["open", server.url.href], { authorize });
    expect((await verify()).status).toBe("matched");
    await browser.run(ref, ["click", "a"], { authorize });
    const deadline = performance.now() + 5000;
    for (;;) {
      const { tabs } = (await browser.run(ref, ["tab", "list"])).data as { tabs: { url: string }[] };
      if (tabs.some(t => t.url === server.url.href + "second")) break;
      if (performance.now() >= deadline) throw Error("Second fixture tab did not open");
      await Bun.sleep(30);
    }
    await expect(verify()).rejects.toThrow("one visible Chrome tab");
  } finally {
    await browser.shutdown();
    server.stop(true);
  }
}, 35_000);

// The fixture advances only after each observed sample. No timing assumption
// about startup, local networking or the first loaded frame.
chromiumTest("Chromium: ordered page events, privacy, cancellation, navigation and owner preemption", async () => {
  const steps = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
  const html = `<!doctype html><body><div id=status>Preparing</div><input type=password id=message>
    <script>(async () => {
      for (let i=0; i<2; i++) {
        const text = await (await fetch("/stage/"+i)).text();
        if (text === "navigate") history.pushState({}, "", "/other");
        document.getElementById("status").textContent = text;
      }
    })()</script>`;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/stage/")) return new Response(await steps[Number(path.at(-1))]!.promise);
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  } });
  const browser = new AgentBrowser({ executable: process.env.GHOST_TEST_AGENT_BROWSER!, chrome: process.env.GHOST_TEST_CHROME,
    previewPorts: [server.port!] }, tempDir(), () => { throw Error("A preview must not store logins"); });
  const ref = { ghostId: "smoke", conversationId: "plan" };
  const authorize = () => {};
  const observe = (plan: ReadPlan, onSample: (text: string) => void = () => {}, signal?: AbortSignal) => {
    const program: ReadPlanRequest["program"] = start => {
      const advance = compileReadPlan(plan)(start);
      return (body, now) => { onSample(body); return advance(body, now); };
    };
    return browser.verifyText(ref, { program, authorize, origin: server.url.origin, signal });
  };
  const pending = { steps: [{ all: ["never"] }], timeout_ms: 12000 };
  try {
    await browser.run(ref, ["open", server.url.href], { authorize });
    const result = await observe({ steps: [{ all: ["Preparing"] }, { any: ["Error", "Saved"] }], confirm_ms: 60 },
      () => steps[0]!.resolve("Saved"));
    expect(result).toEqual({ status: "matched", completed: 2, choices: { 2: 2 } });
    expect(await observe({ steps: [{ all: ["Saved"] }], stop_on: ["Saved"] })).toEqual({ status: "stopped", completed: 0, stop: 1 });
    await browser.run(ref, ["eval", "document.querySelector('input').focus()"]);
    await browser.input(ref, { type: "text", text: "synthetic-message" });
    await browser.run(ref, ["eval", "document.getElementById('status').textContent = document.querySelector('input').value"]);
    expect((await browser.run(ref, ["get", "text", "body"])).data).toMatchObject({ text: "[redacted]" });
    expect(await observe({ steps: [{ any: ["synthetic-message", "[redacted]"] }] })).toEqual({
      status: "matched", completed: 1, choices: { 1: 2 },
    });
    const cancel = new AbortController();
    await expect(observe(pending, () => cancel.abort(), cancel.signal)).rejects.toThrow("interrupted");
    await expect(observe(pending, () => steps[1]!.resolve("navigate"))).rejects.toThrow("interrupted");
    let sampled = 0;
    expect(await observe({ ...pending, timeout_ms: 200 }, () => sampled++)).toEqual({ status: "timeout", completed: 0 });
    expect(sampled).toBeLessThanOrEqual(2);
    const started = Promise.withResolvers<void>();
    const interrupted = observe(pending, () => started.resolve()).then(() => "unexpected match", () => "interrupted");
    expect(await Promise.race([started.promise.then(() => "armed"), interrupted])).toBe("armed");
    const before = performance.now();
    await browser.beginHandoff(ref, authorize);
    expect(await interrupted).toBe("interrupted");
    expect(performance.now() - before).toBeLessThan(2000);
    await expect(observe(pending)).rejects.toThrow();
  } finally {
    for (const step of steps) step.resolve("");
    await browser.shutdown();
    server.stop(true);
  }
}, 35_000);
