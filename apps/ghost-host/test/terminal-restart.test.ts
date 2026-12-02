import { expect, test } from "bun:test";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { TERMINAL_PROTOCOL, TERMINAL_BEARER_PREFIX, type TerminalServerFrame, type TerminalView } from "@ghost/contract";
import { socketPath } from "../src/terminal/broker-wire.ts";

// Host processes and the OS PTY have separate clocks; wait for observable milestones.
async function until<T>(what: string, observe: () => T | false | undefined | null | Promise<T | false | undefined | null>): Promise<T> {
  const deadline = performance.now() + 7_000;
  do {
    const value = await observe();
    if (value) return value;
    await Bun.sleep(25);
  } while (performance.now() < deadline);
  throw new Error(`timed out waiting for ${what}`);
}

function terminalStream(origin: string, token: string, id: string, after?: number) {
  const ws = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/${id}/stream${after === undefined ? "" : `?after=${after}`}`, [TERMINAL_PROTOCOL, `${TERMINAL_BEARER_PREFIX}${token}`]);
  ws.binaryType = "arraybuffer";
  const decoder = new TextDecoder();
  let text = "", offset = 0, replayEnded = false;
  let ready: Extract<TerminalServerFrame, { type: "ready" }> | undefined;
  ws.onmessage = ({ data }) => {
    if (typeof data !== "string") { offset += data.byteLength; text += decoder.decode(data, { stream: true }); }
    else {
      const frame = JSON.parse(data) as TerminalServerFrame;
      if (frame.type === "ready") { ready = frame; offset = frame.offset; }
      else if (frame.type === "replay-end") replayEnded = true;
    }
  };
  return {
    ws, get text() { return text; }, get offset() { return offset; },
    waitForReplay: () => until("PTY replay", () => replayEnded && ready),
    send(command: string) { ws.send(JSON.stringify({ type: "input", data: `${command}\r` })); },
  };
}

async function rejectUnauthenticatedPeer(path: string) {
  const socket = createConnection(path);
  let closed = false;
  let reply = "";
  socket.once("close", () => { closed = true; });
  socket.on("error", () => {});
  socket.on("data", data => { reply += data.toString(); });
  try {
    socket.write(`${JSON.stringify({ auth: "0".repeat(64) })}\n{"request":1,"op":"list"}\n`);
    await until("rejected IPC peer", () => closed);
    expect(reply).toBe("");
  } finally { socket.destroy(); }
}

test("open shell jobs survive Host shutdown and crash without replaying input", async () => {
  const base = mkdtempSync(join(tmpdir(), "ghost-terminal-restart-"));
  const root = join(base, "state");
  const work = join(base, "work");
  const home = join(base, "home");
  for (const path of [root, work, home]) mkdirSync(path);
  writeFileSync(join(root, "config.json"), JSON.stringify({ host: "127.0.0.1", port: 0, desktop: null }));
  writeFileSync(join(work, "await-gate.sh"), `i=0
while [ ! -e "$1.go" ] && [ "$i" -lt 200 ]; do i=$((i+1)); /bin/sleep 0.04; done
[ -e "$1.go" ] || return 1
printf 'run\n' >> "$1.log"
printf 'OFFLINE:%s:%s:%s\n' "$1" "$$" "$SURVIVE_VAR"
`);
  const sock = socketPath(root);
  const exe = process.env.GHOST_TEST_TERMINAL_EXE;
  const argv = exe ? [exe] : [process.execPath, resolve(import.meta.dir, "../src/main.ts")];
  const env = { HOME: home, SHELL: "/bin/sh", TMPDIR: base, PATH: process.env.PATH };
  let proc: Bun.Subprocess | undefined;
  let cleanupTerminals: (() => Promise<void>) | undefined;
  async function start() {
    const file = openSync(join(base, "host.log"), "a");
    try { proc = Bun.spawn([...argv, "serve", "--root", root], { env, stdio: ["ignore", "ignore", file] }); }
    finally { closeSync(file); }
    const child = proc;
    const { port, token } = await until("replacement Host registration", () => {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(readFileSync(join(base, "host.log"), "utf8"));
      try {
        const heard = JSON.parse(readFileSync(join(root, "host.json"), "utf8"));
        return heard.pid === child.pid && heard.port > 0 && heard;
      } catch { return false; }
    });
    const origin = `http://127.0.0.1:${port}`;
    const request = async <T>(path = "", method = "GET", spec?: unknown): Promise<T> => {
      const res = await fetch(`${origin}/api/terminals${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: spec === undefined ? undefined : JSON.stringify(spec), signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw new Error(`${method} terminal returned ${res.status}: ${await res.text()}`);
      return res.json() as Promise<T>;
    };
    cleanupTerminals = async () => {
      for (const t of await request<TerminalView[]>()) await request(`/${t.id}`, "DELETE");
    };
    return { child, origin, token, request };
  }
  try {
    let host = await start();
    const spec = { cwd: work, slot: "session:restart-proof", cols: 80, rows: 24 };
    const { id } = await host.request<{ id: string }>("", "POST", spec);
    let terminal = terminalStream(host.origin, host.token, id);
    await terminal.waitForReplay();
    terminal.send("SURVIVE_VAR=kept; printf 'INITIAL:%s:%s\\n' \"$$\" \"$SURVIVE_VAR\"");
    const [, pid] = await until("initial shell identity", () => terminal.text.match(/INITIAL:(\d+):kept/));
    await rejectUnauthenticatedPeer(sock);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      terminal.send(`printf 'START:%s\\n' "$$"; . ./await-gate.sh ${signal}`);
      await until("command start", () => terminal.text.includes(`START:${pid}`));
      const cursor = terminal.offset;
      host.child.kill(signal);
      await until("Host exit", () => host.child.exitCode !== null || host.child.signalCode !== null);
      if (signal === "SIGTERM") expect(host.child.exitCode).toBe(0);
      await until("old WebSocket close", () => terminal.ws.readyState === WebSocket.CLOSED);
      writeFileSync(join(work, `${signal}.go`), "go");
      const counter = join(work, `${signal}.log`);
      await until("command completed while Host was offline", () => existsSync(counter));
      host = await start();
      const live = await host.request<TerminalView[]>();
      expect(live.filter(t => t.state !== "exited").map(t => t.id)).toEqual([id]);
      expect(await host.request<{ id: string }>("", "POST", spec)).toEqual({ id });
      terminal = terminalStream(host.origin, host.token, id, cursor);
      expect(await terminal.waitForReplay()).toMatchObject({ offset: cursor, reset: false });
      await until("offline output on reattach", () => terminal.text.includes(`OFFLINE:${signal}:${pid}:kept`));
      expect(terminal.text).not.toContain(`INITIAL:${pid}:`);
      expect(readFileSync(counter, "utf8")).toBe("run\n");
    }
    await host.request(`/${id}`, "DELETE");
    expect(await host.request<TerminalView[]>()).toEqual([]);
    await until("closed terminal stream", () => terminal.ws.readyState === WebSocket.CLOSED);
  } finally {
    if (existsSync(sock)) {
      try {
        if (!proc || proc.exitCode !== null || proc.signalCode !== null) await start();
        await cleanupTerminals?.();
      } catch { /* Preserve failure evidence; don't remove a live broker socket. */ }
    }
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      await until("final Host exit", () => proc!.exitCode !== null || proc!.signalCode !== null).catch(() => proc!.kill("SIGKILL"));
    }
    await until("empty broker teardown", () => !existsSync(sock));
    rmSync(dirname(sock), { recursive: true, force: true });
    rmSync(base, { recursive: true, force: true });
  }
}, 50_000);
