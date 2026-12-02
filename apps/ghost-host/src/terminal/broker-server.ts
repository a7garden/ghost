import { Database } from "bun:sqlite";
import { chmodSync, closeSync, lstatSync, openSync, unlinkSync, type Stats } from "node:fs";
import { createServer, type Socket } from "node:net";
import { TerminalCreate, TerminalSize, validate } from "@ghost/contract";
import { CommandError, conflict, invalid } from "../core/errors.ts";
import { brokerKey, readFrames, sendFrame, socketPath, verifyBrokerKey, type BrokerMessage } from "./broker-wire.ts";
import { Terminals } from "./index.ts";

const IDLE_CHECK_MS = 2_000;
const AUTH_TIMEOUT_MS = 2_000;
const MAX_CONNECTIONS = 16;
const MAX_PENDING_REQUESTS = 64;
const OUTPUT_CHUNK_BYTES = 512 * 1024; // Base64 plus the frame envelope must fit under the wire limit.
const heldLocks = new Set<string>();

type Peer = { socket: Socket; disconnect(): void };
type IncomingRequest = { request: unknown } & Partial<Record<"op" | "id" | "spec" | "size" | "data" | "binary" | "after" | "stream", unknown>>;

function errorCode(error: unknown): unknown {
  return error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
}

function acquireLock(path: string): () => void {
  if (heldLocks.has(path)) throw conflict("터미널 브로커가 이미 실행 중입니다.");
  // Never unlink the database: another process may already have opened that inode.
  try { closeSync(openSync(path, "wx", 0o600)); }
  catch (error) { if (errorCode(error) !== "EEXIST") throw error; }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid!() || (stat.mode & 0o7777) !== 0o600) {
    throw new Error("unsafe terminal broker lock file");
  }
  const db = new Database(path, { create: false, readwrite: true });
  try {
    db.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    const code = errorCode(error);
    if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") throw conflict("터미널 브로커가 이미 실행 중입니다.");
    throw error;
  }
  heldLocks.add(path);
  return () => { db.close(); heldLocks.delete(path); };
}

function socketStat(path: string): Stats | undefined {
  try {
    const stat = lstatSync(path);
    if (!stat.isSocket() || stat.uid !== process.getuid!()) throw new Error("unsafe terminal broker socket");
    return stat;
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
}

function send(socket: Socket, message: BrokerMessage): void {
  try { sendFrame(socket, message); }
  catch { socket.destroy(); }
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function terminalId(id: unknown): string {
  if (typeof id !== "string" || id.length === 0) throw invalid("터미널 ID가 올바르지 않습니다.");
  return id;
}

function streamId(id: unknown): number {
  if (!isIndex(id)) throw invalid("터미널 스트림 ID가 올바르지 않습니다.");
  return id;
}

function servePeer(socket: Socket, terminals: Terminals, key: string, onAuthorize: (peer: Peer) => void, onClose: (peer: Peer) => void): Peer {
  const peer = { socket, disconnect };
  const authTimer = setTimeout(disconnect, AUTH_TIMEOUT_MS);
  const attachments = new Map<number, () => void>();
  const pending: unknown[] = [];
  let connected = true;
  let authorized = false;
  let waiting = false;

  function disconnect(): void {
    if (!connected) return;
    connected = false;
    clearTimeout(authTimer);
    pending.length = 0;
    for (const detach of attachments.values()) detach();
    attachments.clear();
    socket.destroy();
    onClose(peer);
  }

  function run(message: IncomingRequest) {
    switch (message.op) {
      case "list": return terminals.list();
      case "busy": return terminals.busy();
      case "has": return terminals.has(terminalId(message.id));
      case "create": {
        if (!validate(TerminalCreate, message.spec)) throw invalid("터미널 생성 설정이 올바르지 않습니다.");
        return terminals.create(message.spec);
      }
      case "close": return terminals.closeTerminal(terminalId(message.id));
      case "resize": {
        if (!validate(TerminalSize, message.size)) throw invalid("터미널 크기가 올바르지 않습니다.");
        return terminals.resize(terminalId(message.id), message.size);
      }
      case "input": {
        const { data, binary } = message;
        if (typeof data !== "string" || data.length > 65_536 || (binary !== undefined && typeof binary !== "boolean")) {
          throw invalid("터미널 입력 형식이 올바르지 않습니다.");
        }
        return terminals.input(terminalId(message.id), data, binary);
      }
      case "attach": {
        const { after } = message;
        if (after !== undefined && !isIndex(after)) throw invalid("출력 위치가 올바르지 않습니다.");
        const stream = streamId(message.stream);
        if (attachments.has(stream)) throw conflict("터미널 스트림이 이미 열려 있습니다.");
        let exited = false;
        const detach = terminals.attach(terminalId(message.id), after, frame => {
          if (frame instanceof Uint8Array) {
            for (let i = 0; i < frame.byteLength && !socket.destroyed; i += OUTPUT_CHUNK_BYTES) {
              const bytes = Buffer.from(frame.buffer, frame.byteOffset + i, Math.min(OUTPUT_CHUNK_BYTES, frame.byteLength - i));
              send(socket, { stream, frame: bytes.toString("base64") });
            }
          } else {
            if (frame.type === "exit") {
              exited = true;
              attachments.delete(stream);
            }
            send(socket, { stream, frame });
          }
        });
        if (exited || !connected || socket.destroyed) detach();
        else attachments.set(stream, detach);
        return;
      }
      case "detach": {
        const stream = streamId(message.stream);
        attachments.get(stream)?.();
        attachments.delete(stream);
        return;
      }
      default: throw invalid("터미널 요청 종류가 올바르지 않습니다.");
    }
  }

  function reject(request: number, error: unknown): void {
    const refusal = error instanceof CommandError ? error : new CommandError("internal", "터미널 요청을 처리하지 못했습니다.");
    send(socket, { request, error: { code: refusal.code, message: refusal.message } });
  }

  function receive(raw: unknown): void {
    if (!connected || socket.destroyed) return;
    if (!authorized) {
      if (raw === null || typeof raw !== "object" || !("auth" in raw) || !verifyBrokerKey(key, raw.auth)) {
        disconnect();
        return;
      }
      authorized = true;
      clearTimeout(authTimer);
      onAuthorize(peer);
      send(socket, { ready: true });
      return;
    }
    if (waiting) {
      if (pending.length === MAX_PENDING_REQUESTS) disconnect();
      else pending.push(raw);
      return;
    }
    if (raw === null || typeof raw !== "object" || !("request" in raw) || !isIndex(raw.request)) {
      disconnect();
      return;
    }
    const message: IncomingRequest = raw;
    const request = raw.request;
    try {
      const value = run(message);
      // The synchronous operations need no queue. A close may reap a PTY asynchronously;
      // pause reads and drain any frames already delivered in the same batch in order.
      if (value instanceof Promise) {
        waiting = true;
        void value.then(
          () => send(socket, { request }),
          error => reject(request, error),
        ).then(() => {
          waiting = false;
          while (!waiting && connected && !socket.destroyed && pending.length) receive(pending.shift());
          if (!waiting && connected && !socket.destroyed) socket.resume();
        }).catch(disconnect);
        socket.pause();
      } else if (request !== 0 || (message.op !== "input" && message.op !== "detach")) {
        send(socket, { request, value });
      }
    } catch (error) {
      reject(request, error);
    }
  }

  socket.once("close", disconnect);
  socket.on("error", disconnect);
  readFrames<unknown>(socket, receive);
  return peer;
}

async function listen(root: string, path: string, key: string): Promise<void> {
  const connections = new Set<Peer>();
  let peer: Peer | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let bound: Stats | undefined;
  let stopping = false;
  let failed = false;
  const ready = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const stop = () => { stopping = true; finished.resolve(); };
  const fail = () => { failed = true; ready.resolve(); stop(); };
  const terminals = new Terminals(root, { onEvent(terminal, event) {
    if (peer) send(peer.socket, { terminal, event });
  } });

  function scheduleIdle(): void {
    if (stopping || peer || idleTimer) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (terminals.list().some(terminal => terminal.state !== "exited")) scheduleIdle();
      else stop();
    }, IDLE_CHECK_MS);
  }

  const server = createServer(socket => {
    if (stopping || connections.size >= MAX_CONNECTIONS) {
      socket.on("error", () => socket.destroy());
      socket.destroy();
      return;
    }
    connections.add(servePeer(socket, terminals, key, next => {
      // The new Host can authenticate before the broker receives EOF from its predecessor.
      const previous = peer;
      peer = next;
      previous?.disconnect();
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }, closed => {
      connections.delete(closed);
      if (peer === closed) {
        peer = undefined;
        scheduleIdle();
      }
    }));
  });
  server.on("error", fail);
  server.once("listening", () => {
    try {
      bound = socketStat(path);
      if (!bound) throw new Error("missing terminal broker socket");
      chmodSync(path, 0o600);
      ready.resolve();
    } catch { fail(); }
  });
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    if (socketStat(path)) unlinkSync(path);
    server.listen(path);
    await ready.promise;
    scheduleIdle();
    await finished.promise;
    if (failed) throw new Error("terminal broker listener failed");
  } finally {
    clearTimeout(idleTimer);
    for (const connection of connections) connection.disconnect();
    try {
      try {
        if (server.listening) {
          const { promise, resolve, reject } = Promise.withResolvers<void>();
          server.close(error => error ? reject(error) : resolve());
          await promise;
        }
      } finally {
        await terminals.shutdown();
      }
    } finally {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
      // Node may remove the socket at close. Otherwise remove only the one we bound.
      if (bound) {
        const current = socketStat(path);
        if (current?.dev === bound.dev && current.ino === bound.ino) unlinkSync(path);
      }
    }
  }
}

/** The broker owns only PTYs; it never opens the Host's ledger or state lock. */
export async function serveTerminalBroker(root: string): Promise<void> {
  try {
    const path = socketPath(root);
    const release = acquireLock(`${path}.db`);
    try { await listen(root, path, brokerKey(root)); }
    finally { release(); }
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new Error("터미널 브로커를 실행하지 못했습니다.");
  }
}
