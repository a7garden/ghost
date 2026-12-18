import { expect, test } from "bun:test";
import { AgentBrowser } from "../src/integrations/browser.ts";
import { tempDir } from "./support.ts";

const chromiumTest = process.env.GHOST_TEST_AGENT_BROWSER ? test : test.skip;

chromiumTest("live keyboard: a canvas gets physical keys, not a paste into the previous editor", async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(
    `<!doctype html><input type=search id=q><canvas id=canvas tabindex=0></canvas>
    <script>window.strokes=[]; for (const name of ["keydown","keyup"]) {
      canvas.addEventListener(name, e => strokes.push([name,e.code]));
    }</script>`, { headers: { "Content-Type": "text/html" } }) });
  const ref = { ghostId: "keyboard", conversationId: "keyboard" };
  const browser = new AgentBrowser({ executable: process.env.GHOST_TEST_AGENT_BROWSER!,
    chrome: process.env.GHOST_TEST_CHROME, previewPorts: [server.port!] }, tempDir(), () => {});
  const evaluate = async (script: string) => (await browser.run(ref, ["eval", script])).data;
  try {
    await browser.run(ref, ["open", server.url.href], { authorize: () => {} });
    const press = async (key: string, code: string, keyCode: number) => {
      await browser.input(ref, { type: "key", event: "down", key, code, keyCode, text: key });
      await browser.input(ref, { type: "key", event: "up", key, code, keyCode });
    };
    await evaluate("q.focus()");
    await press("a", "KeyA", 65);
    await browser.input(ref, { type: "text", text: "한글" });
    expect(await evaluate("q.value")).toMatchObject({ result: "a한글" });
    await evaluate("canvas.focus()");
    await press("w", "KeyW", 87);
    await press(" ", "Space", 32);
    expect(await evaluate("strokes")).toMatchObject({ result: [["keydown", "KeyW"], ["keyup", "KeyW"], ["keydown", "Space"], ["keyup", "Space"]] });
    await expect(browser.input(ref, { type: "text", text: "paste" })).rejects.toMatchObject({ code: "conflict" });
    expect(await evaluate("[q.value, document.activeElement.id]")).toMatchObject({ result: ["a한글", "canvas"] });
  } finally {
    await browser.shutdown();
    server.stop(true);
  }
}, 30_000);
