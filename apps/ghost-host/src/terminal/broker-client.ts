import { createConnection, type Socket } from "node:net";
import { resolve } from "node:path";
import type { ErrorCode, TerminalAgentEvent, TerminalCreate, TerminalServerFrame, TerminalSize, TerminalView } from "@ghost/contract";
import { CommandError } from "../core/errors.ts";
import { brokerKey, readFrames, sendFrame, socketPath, type BrokerMessage, type BrokerRequest } from "./broker-wire.ts";
import { shellEnvironment, type TerminalService } from "./index.ts";

type Operation<T = BrokerRequest> = T extends unknown ? Omit<T, "request"> : never;
type Stream = { send(frame: TerminalServerFrame | Uint8Array): void; disconnected?(): void };
const unavailable = () => new CommandError("unavailable", "터미널 연결이 끊겼습니다. 다시 연결해 주세요.");

export class TerminalBroker implements TerminalService {
  private readonly path: string;
  private socket?: Socket;
  private connecting?: Promise<Socket | null>;
  private stopped = false;
  private serial = 0;
  private readonly requests = new Map<number, (reply?: Extract<BrokerMessage, { request: number }>) => void>();
  private readonly streams = new Map<number, Stream>();

  constructor(private readonly root: string, private readonly notify: (view: TerminalView, event: TerminalAgentEvent) => void, log: (message: string, error: unknown) => void) {
    this.path = socketPath(root);
    // Resume passive terminal activity observation even if no app is open yet.
    void this.connection().catch(error => log("터미널에 다시 연결하지 못했습니다.", error));
  }

  private dial(): Promise<Socket | null> {
    const { promise, resolve, reject } = Promise.withResolvers<Socket | null>();
    const socket = createConnection(this.path);
    const timer = setTimeout(() => { reject(unavailable()); socket.destroy(); }, 1500);
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve(null);
      else reject(error);
    });
    socket.once("close", () => {
      clearTimeout(timer);
      reject(unavailable());
      if (this.socket !== socket) return;
      this.socket = undefined;
      for (const complete of this.requests.values()) complete();
      for (const stream of this.streams.values()) stream.disconnected?.();
      this.streams.clear();
    });
    socket.once("connect", () => {
      if (this.stopped) { resolve(null); socket.destroy(); return; }
      try { sendFrame(socket, { auth: brokerKey(this.root) }); }
      catch (error) { reject(error); socket.destroy(); }
    });
    readFrames<BrokerMessage>(socket, message => {
      if ("ready" in message) {
        if (this.stopped) { resolve(null); socket.destroy(); return; }
        clearTimeout(timer);
        this.socket = socket;
        resolve(socket);
      } else if (this.socket !== socket) {
        socket.destroy();
      } else if ("request" in message) {
        this.requests.get(message.request)?.(message);
      } else if ("stream" in message) {
        this.streams.get(message.stream)?.send(typeof message.frame === "string" ? Buffer.from(message.frame, "base64") : message.frame);
      } else {
        this.notify(message.terminal, message.event);
      }
    });
    return promise;
  }

  private async establish(start: boolean): Promise<Socket | null> {
    const existing = await this.dial();
    if (existing || !start || this.stopped) return existing;
    brokerKey(this.root);
    const argv = [process.execPath];
    if (!import.meta.path.startsWith("/$bunfs/")) argv.push(resolve(import.meta.dir, "../main.ts"));
    const child = Bun.spawn([...argv, "terminal-broker", "--root", this.root], {
      detached: true, stdio: ["ignore", "ignore", "inherit"], env: shellEnvironment(this.root, this.root),
    });
    child.unref();
    const deadline = performance.now() + 5000;
    do {
      await Bun.sleep(40);
      if (this.stopped) return null;
      const socket = await this.dial();
      if (socket) return socket;
    } while (performance.now() < deadline);
    throw unavailable();
  }

  private async connection(start = false): Promise<Socket | null> {
    while (!this.stopped) {
      if (this.socket && !this.socket.destroyed) return this.socket;
      // Let the old connection settle all pending requests before publishing a replacement.
      if (this.socket) {
        const { promise, resolve } = Promise.withResolvers<void>();
        this.socket.once("close", resolve);
        await promise;
      }
      if (this.connecting) {
        const socket = await this.connecting;
        if (socket || !start) return socket;
        continue;
      }
      this.connecting = this.establish(start).finally(() => { this.connecting = undefined; });
      return this.connecting;
    }
    return null;
  }

  private async request<T>(operation: Operation, fallback?: T, start = false): Promise<T> {
    const socket = await this.connection(start);
    if (!socket) {
      if (start) throw unavailable();
      return fallback as T;
    }
    return this.call<T>(socket, operation);
  }

  private call<T>(socket: Socket, operation: Operation): Promise<T> {
    const request = ++this.serial;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const finish = (reply?: Extract<BrokerMessage, { request: number }>) => {
      clearTimeout(timer);
      this.requests.delete(request);
      if (!reply) reject(unavailable());
      else if (reply.error) reject(new CommandError(reply.error.code as ErrorCode, reply.error.message));
      else resolve(reply.value as T);
    };
    const timer = setTimeout(() => { finish(); socket.destroy(); }, 10_000);
    this.requests.set(request, finish);
    sendFrame(socket, { ...operation, request });
    return promise;
  }

  list(): Promise<TerminalView[]> { return this.request({ op: "list" }, []); }
  has(id: string): Promise<boolean> { return this.request({ op: "has", id }, false); }
  busy(): Promise<boolean> { return this.request({ op: "busy" }, false); }
  create(spec: TerminalCreate): Promise<string> { return this.request<string>({ op: "create", spec }, undefined, true); }
  closeTerminal(id: string): Promise<void> { return this.request({ op: "close", id }); }
  resize(id: string, size: TerminalSize): Promise<void> { return this.request({ op: "resize", id, size }); }

  attach(id: string, after: number | undefined, send: Stream["send"], disconnected?: Stream["disconnected"]): () => void {
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      disconnected?.();
      return () => {};
    }
    const stream = ++this.serial;
    this.streams.set(stream, { send, disconnected });
    void this.call(socket, { op: "attach", id, after, stream }).catch(() => {
      if (this.streams.delete(stream)) disconnected?.();
    });
    return () => {
      if (this.streams.delete(stream) && this.socket === socket) {
        sendFrame(socket, { request: 0, op: "detach", stream } satisfies BrokerRequest);
      }
    };
  }

  input(id: string, data: string, binary?: boolean): void {
    // Physical input is never queued or replayed across a lost broker connection.
    if (this.socket) sendFrame(this.socket, { request: 0, op: "input", id, data, binary } satisfies BrokerRequest);
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.socket?.destroy();
    await this.connecting?.catch(() => {});
  }
}
