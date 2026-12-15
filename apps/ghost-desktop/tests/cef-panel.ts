import { ChromeLoginObserver } from "../../ghost-host/src/integrations/browser-login.ts";
import { LoginCapture } from "../../ghost-host/src/integrations/login-capture.ts";
import { spawn } from "node:child_process";
import { ChromeViewportFrames } from "../../ghost-host/src/integrations/browser-frames.ts";
import { BrowserCdp } from "../../ghost-host/src/integrations/browser-cdp.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
// Only an isolated debug build with a fixed local fixture and no external navigation.
// Multiple clients here deliberately share one authority, never different conversations.
const run = process.argv[2];
assert.ok(run && run.startsWith(join(process.cwd(), "dist/cef-check/run.")));
const dir = mkdtempSync(join(tmpdir(), "ghost-cef-"));
const child = spawn(
  "./Probe.app/Contents/MacOS/Probe",
  [
    "--remote-debugging-pipe",
    "--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
  {
    cwd: run,
    env: { ...process.env, GHOST_CONSOLE_CONFIG: join(run, "console.json") },
    stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"],
  },
);
const input = child.stdio[3] as NodeJS.WritableStream;
const output = child.stdio[4] as NodeJS.ReadableStream;
const route = "/devtools/browser/" + crypto.randomUUID();
type Client = { send(data: string): unknown; close(): void };
let serial = 0;
type Pending = { client: Client; id?: number };
const pending = new Map<number, Pending>();
const sessions = new Map<string, Client>();
const roots = new Map<Client, string>();
const queues = new Map<Client, string[]>();
function send(client: Client, raw: string) {
  const root = roots.get(client);
  if (!root) {
    queues.get(client)?.push(raw);
    return;
  }
  const cmd = JSON.parse(raw);
  if (cmd.sessionId && sessions.get(cmd.sessionId) !== client)
    return client.close();
  pending.set(++serial, { client, id: cmd.id });
  input.write(
    JSON.stringify({ ...cmd, sessionId: cmd.sessionId ?? root, id: serial }) +
      "\0",
  );
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req, s) {
    if (
      !req.headers.has("origin") &&
      new URL(req.url).pathname === route &&
      s.upgrade(req)
    )
      return;
    return new Response(null, { status: 404 });
  },
  websocket: {
    open(client) {
      queues.set(client, []);
      pending.set(++serial, { client });
      input.write(
        JSON.stringify({ id: serial, method: "Target.attachToBrowserTarget" }) +
          "\0",
      );
    },
    message(client, data) {
      send(client, String(data));
    },
    close(client) {
      const sessionId = roots.get(client);
      if (sessionId)
        input.write(
          JSON.stringify({
            id: ++serial,
            method: "Target.detachFromTarget",
            params: { sessionId },
          }) + "\0",
        );
      roots.delete(client);
      queues.delete(client);
      for (const [session, c] of sessions)
        if (c === client) sessions.delete(session);
      for (const [id, p] of pending)
        if (p.client === client) pending.delete(id);
    },
  },
});
const endpoint = "ws://127.0.0.1:" + server.port + route;
let buf = "";
output.setEncoding("utf8");
output.on("data", (chunk) => {
  buf += chunk;
  while (buf.includes("\0")) {
    const i = buf.indexOf("\0");
    const message = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    const reply = pending.get(message.id);
    const client = reply?.client ?? sessions.get(message.sessionId);
    if (!client) continue;
    if (reply) {
      pending.delete(message.id);
      if (reply.id === undefined) {
        const root = message.result?.sessionId;
        if (!root) {
          client.close();
          continue;
        }
        roots.set(client, root);
        sessions.set(root, client);
        for (const raw of queues.get(client) ?? []) send(client, raw);
        queues.delete(client);
        continue;
      }
      message.id = reply.id;
      if (message.result?.sessionId)
        sessions.set(message.result.sessionId, client);
    }
    if (message.method === "Target.attachedToTarget")
      sessions.set(message.params.sessionId, client);
    if (message.method === "Target.detachedFromTarget")
      sessions.delete(message.params.sessionId);
    if (message.sessionId === roots.get(client)) delete message.sessionId;
    client.send(JSON.stringify(message));
  }
});
const env = {
  HOME: dir,
  PATH: process.env.PATH!,
  AGENT_BROWSER_SOCKET_DIR: dir,
  AGENT_BROWSER_NO_VERSION_CHECK: "1",
};
async function cli(...args: string[]) {
  const p = Bun.spawn(
    [
      "agent-browser",
      "--session",
      "embed",
      "--cdp",
      endpoint,
      "--json",
      ...args,
    ],
    { env, stdout: "pipe", stderr: "pipe", timeout: 7500 },
  );
  const out = await p.stdout.text();
  if (await p.exited) throw Error("Agent failed: " + out.slice(0, 125));
  return JSON.parse(out).data;
}
let observer: ChromeLoginObserver | undefined;
let frames: ChromeViewportFrames | undefined, cdp: BrowserCdp | undefined;
try {
  await Bun.sleep(2900);
  const click = async (title: string) => {
    const s = await Bun.spawn(
      [
        "geist",
        "state",
        "pid:" + child.pid,
        "--no-image",
        "--no-prompt",
        "--max-nodes",
        "220",
      ],
      { stdout: "pipe" },
    ).stdout.json();
    const id = s.data.nodes.find(
      (n: any) => n.title === title && n.role === "AXButton",
    )?.id;
    assert.ok(id, title);
    assert.equal(
      await Bun.spawn(
        [
          "geist",
          "click",
          "pid:" + child.pid,
          "--element",
          String(id),
          "--snapshot",
          s.data.snapshot_id,
          "--no-prompt",
        ],
        { stdout: "ignore" },
      ).exited,
      0,
    );
    await Bun.sleep(900);
  };
  await click("브라우저");
  const state = await Bun.spawn(
    [
      "geist",
      "state",
      "pid:" + child.pid,
      "--no-image",
      "--no-prompt",
      "--max-nodes",
      "220",
    ],
    { stdout: "pipe" },
  ).stdout.json();
  const id = state.data.nodes.find(
    (n: any) => n.role === "AXTextField" && n.title === "웹 주소",
  )?.id;
  assert.ok(id, "address");
  await Bun.spawn(
    [
      "geist",
      "set-value",
      "pid:" + child.pid,
      String(id),
      "example.org",
      "--snapshot",
      state.data.snapshot_id,
      "--no-prompt",
    ],
    { stdout: "ignore" },
  ).exited;
  await Bun.sleep(300);
  await click("이동");
  await Bun.sleep(3000);
  cdp = await BrowserCdp.connect(endpoint);
  const { targetInfos } = await cdp.request("Target.getTargets");
  const page = (targetInfos as any[]).find((t) => t.title === "Ghost check");
  assert.ok(page);
  const { sessionId } = await cdp.request("Target.attachToTarget", {
    targetId: page.targetId,
    flatten: true,
  });
  async function read() {
    return (
      (
        await cdp!.request(
          "Runtime.evaluate",
          { expression: `document.querySelector('input').value` },
          sessionId as string,
        )
      ).result as any
    ).value;
  }
  assert.equal(await read(), "native draft");
  const noop = () => {};
  observer = await ChromeLoginObserver.start(
    endpoint,
    new LoginCapture(async () => {}, noop),
    {
      isCurrent: () => true,
      nativeAllowed: () => true,
      ownerApiActive: () => false,
      activity: noop,
      secret: noop,
      privacy: noop,
      windowClosed: noop,
      ended: noop,
    },
  );
  console.log("observer attached");
  const independent = await BrowserCdp.connect(endpoint);
  const other = await independent.request("Target.getTargets");
  assert.ok(
    (other.targetInfos as any[]).some((t) => t.targetId === page.targetId),
  );
  console.log("independent browser session sees the same target");
  independent.close();
  const result = Promise.withResolvers<string>();
  frames = new ChromeViewportFrames({
    getCdpUrl: async () => endpoint,
    isCurrent: () => true,
    onFrame: (f) => result.resolve(`${f.width}x${f.height}`),
    onError: () => result.reject(Error("frame failed")),
  });
  frames.request({ targetId: page.targetId, maxFps: 5 });
  console.log("frame", await result.promise);
  assert.equal((await cli("get", "title")).title, "Ghost check");
  await cli("fill", "input", "shared draft");
  assert.equal(await read(), "shared draft");
  console.log("shared input passed");
  await Bun.sleep(500);
  const shot = await Bun.spawn(
    ["geist", "state", "pid:" + child.pid, "--no-prompt", "--max-nodes", "100"],
    { stdout: "pipe" },
  ).stdout.json();
  await Bun.spawn(
    [
      "sips",
      "-Z",
      "750",
      shot.artifacts[0],
      "--out",
      join(run, "../shell.png"),
    ],
    { stdout: "ignore" },
  ).exited;
} finally {
  observer?.close();
  frames?.close();
  cdp?.close();
  await server.stop(true);
  child.kill();
  await Bun.spawn(["agent-browser", "--session", "embed", "close"], {
    env,
    stdout: "ignore",
    stderr: "ignore",
    timeout: 3000,
  }).exited;
  rmSync(dir, { recursive: true, force: true });
}
