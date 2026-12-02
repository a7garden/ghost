import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import type { TerminalAgentEvent, TerminalCreate, TerminalServerFrame, TerminalSize, TerminalView } from "@ghost/contract";
import { atomicWrite } from "../update/storage.ts";

export type BrokerRequest = { request: number } & (
  | { op: "list" | "busy" }
  | { op: "has" | "close"; id: string }
  | { op: "create"; spec: TerminalCreate }
  | { op: "input"; id: string; data: string; binary?: boolean }
  | { op: "resize"; id: string; size: TerminalSize }
  | { op: "attach"; id: string; after?: number; stream: number }
  | { op: "detach"; stream: number }
);
export type BrokerInput = BrokerRequest | { auth: string };
export type BrokerMessage =
  | { ready: true }
  | { request: number; value?: unknown; error?: { code: string; message: string } }
  | { stream: number; frame: TerminalServerFrame | string }
  | { terminal: TerminalView; event: TerminalAgentEvent };

export function terminalRuntimeDir(): string {
  return join(realpathSync("/tmp"), `ghost-pty-${process.getuid!()}`);
}

// sockaddr_un is only 104 bytes on macOS. The owner-only directory protects the
// socket from other users, and the canonical root hash separates Host instances.
export function socketPath(root: string): string {
  const digest = createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 32);
  const parent = terminalRuntimeDir();
  const dir = join(parent, digest);
  for (const path of [parent, dir]) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o777) !== 0o700) throw new Error("unsafe terminal runtime directory");
  }
  return join(dir, "terminal-v1.sock");
}

// The capability stays in the sealed runtime directory, never in a state backup.
export function brokerKey(root: string): string {
  const path = join(dirname(socketPath(root)), "auth.key");
  let value: string;
  try { value = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    value = randomBytes(32).toString("hex");
    atomicWrite(path, value);
  }
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("invalid terminal broker key");
  return value;
}

export function verifyBrokerKey(key: string, candidate: unknown): boolean {
  return typeof candidate === "string" && /^[0-9a-f]{64}$/.test(candidate) && timingSafeEqual(Buffer.from(key), Buffer.from(candidate));
}

const MAX_FRAME = 1024 * 1024;
const MAX_BUFFERED = 2 * 1024 * 1024;

export function readFrames<T>(socket: Socket, receive: (message: T) => void): void {
  let pending = "";
  socket.setEncoding("utf8");
  socket.on("data", (text: string) => {
    let start = 0;
    try {
      for (;;) {
        const end = text.indexOf("\n", start);
        if (end === -1) break;
        if (pending.length + end - start > MAX_FRAME) throw new Error("terminal frame too large");
        receive(JSON.parse(pending + text.slice(start, end)) as T);
        if (socket.destroyed) return;
        pending = "";
        start = end + 1;
      }
      pending += text.slice(start);
      if (pending.length > MAX_FRAME) throw new Error("terminal frame too large");
    } catch { socket.destroy(); }
  });
}

export function sendFrame(socket: Socket, message: unknown): void {
  if (socket.destroyed) return;
  const frame = `${JSON.stringify(message)}\n`;
  if (Buffer.byteLength(frame) + socket.writableLength > MAX_BUFFERED) { socket.destroy(); return; }
  try { socket.write(frame); } catch { socket.destroy(); }
}
