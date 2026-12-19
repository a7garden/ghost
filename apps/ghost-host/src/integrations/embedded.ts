import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { CommandError } from '../core/errors.ts';

// CDP browser targets share a profile. Multiplex ONLY the renderer, trusted login
// observer and agent of the same Host session. A lease cannot be transferred,
// not even to a new session with the same conversation ID.
function relay(input: Socket) {
  const output = input;
  const route = '/devtools/browser/' + crypto.randomUUID();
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
      const queue = queues.get(client);
      if (!queue || queue.length >= 64) return client.close();
      queue.push(raw);
      return;
    }
    const cmd = JSON.parse(raw);
    if (cmd.sessionId && sessions.get(cmd.sessionId) !== client) return client.close();
    if (pending.size > 1024 || input.writableLength > 32 * 1024 * 1024) return client.close();
    pending.set(++serial, { client, id: cmd.id });
    input.write(JSON.stringify({ ...cmd, sessionId: cmd.sessionId ?? root, id: serial }) + '\0');
  }
  const server = Bun.serve({
    idleTimeout: 0,
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, s) {
      if (!req.headers.has('origin') && new URL(req.url).pathname === route && s.upgrade(req)) return;
      return new Response(null, { status: 404 });
    },
    websocket: {
      idleTimeout: 0,
      maxPayloadLength: 16 * 1024 * 1024,
      open(client) {
        queues.set(client, []);
        pending.set(++serial, { client });
        input.write(JSON.stringify({ id: serial, method: 'Target.attachToBrowserTarget' }) + '\0');
      },
      message(client, data) {
        try {
          send(client, String(data));
        } catch {
          client.close();
        }
      },
      close(client) {
        const sessionId = roots.get(client);
        if (sessionId)
          input.write(
            JSON.stringify({
              id: ++serial,
              method: 'Target.detachFromTarget',
              params: { sessionId },
            }) + '\0',
          );
        roots.delete(client);
        queues.delete(client);
        for (const [session, c] of sessions) if (c === client) sessions.delete(session);
        for (const [id, p] of pending) if (p.client === client) pending.delete(id);
      },
    },
  });
  const endpoint = 'ws://127.0.0.1:' + server.port + route;

  let buf = '';
  output.setEncoding('utf8');
  output.on('data', (chunk) => {
    try {
      if (buf.length + chunk.length > 32 * 1024 * 1024) return output.destroy();
      buf += chunk;
      while (buf.includes('\0')) {
        const i = buf.indexOf('\0');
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
          if (message.result?.sessionId) sessions.set(message.result.sessionId, client);
        }
        if (message.method === 'Target.attachedToTarget') sessions.set(message.params.sessionId, client);
        if (message.method === 'Target.detachedFromTarget') sessions.delete(message.params.sessionId);
        if (message.sessionId === roots.get(client)) delete message.sessionId;
        client.send(JSON.stringify(message));
      }
    } catch {
      output.destroy();
    }
  });
  return {
    endpoint,
    stop: () => {
      void server.stop(true);
      input.destroy();
    },
  };
}

export class EmbeddedLease {
  readonly id = crypto.randomUUID();
  private socket?: Socket;
  private bridge?: ReturnType<typeof relay>;
  private owner?: object;
  readonly blank = crypto.randomUUID();
  private prepared = false;
  private network?: number | 'public';

  ready(tab: string) {
    if (!this.connected || tab !== this.blank) throw new CommandError('conflict', 'Mac 브라우저 탭이 변경되었습니다.');
    if (!this.owner) this.prepared = true;
  }
  get available() { return this.connected && !this.owner && this.prepared; }
  get destination() { return this.connected ? this.network : undefined; }
  private closed = false;
  private constructor(
    private readonly listener: ReturnType<typeof createServer>,
    readonly path: string,
    private readonly ended: () => void,
  ) {}
  static async listen(dir: string, ended: () => void) {
    const listener = createServer();
    const lease = new EmbeddedLease(listener, join(dir, 'cef-' + crypto.randomUUID()), ended);
    const timeout = setTimeout(() => lease.close(), 15000).unref();
    listener.on('connection', (socket) => {
      if (lease.closed || lease.socket) {
        socket.destroy();
        return;
      }
      clearTimeout(timeout);
      listener.close();
      lease.socket = socket;
      // An app may quit without opening the dock. Observe EOF even before the
      // first CDP client attaches. No commands are sent prior to claim().
      socket.resume();
      socket.on('error', () => lease.close());
      socket.on('close', () => lease.close());
    });
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(lease.path, () => {
        listener.off('error', reject);
        listener.on('error', () => lease.close());
        resolve();
      });
    });
    return lease;
  }
  claim(owner: object, destination: number | 'public' = 'public') {
    if (!this.socket || this.closed || (this.owner && (this.owner !== owner || this.network !== destination)))
      throw new CommandError('conflict', '이 Mac 브라우저는 다른 대화에 연결되어 있습니다.');
    this.owner = owner;
    this.network = destination;
    this.bridge ??= relay(this.socket);
  }
  get connected() {
    return !this.closed && !!this.socket;
  }
  endpoint(owner: object) {
    if (!this.connected || !this.bridge || this.owner !== owner)
      throw new CommandError('conflict', 'Mac 브라우저 연결이 종료되었습니다.');
    return this.bridge.endpoint;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.listener.close();
    this.bridge?.stop();
    this.socket?.destroy();
    this.ended();
  }
}
