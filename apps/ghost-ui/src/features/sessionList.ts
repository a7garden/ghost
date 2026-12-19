import type { CodingSession } from '@ghost/contract';
import type { HostClient } from '../host/client';

// One list read per Host, even with the sidebar, workbench and split panes mounted.
// Capture each pane's SSE revision before reading so a late list cannot undo a newer event.
type Listener = {
  start(): (rows: CodingSession[]) => void;
  error(reason: unknown): void;
};
const feeds = new WeakMap<HostClient, { readers: Set<Listener>; stop(): void }>();

export function subscribeSessionList(client: HostClient, listener: Listener) {
  const existing = feeds.get(client);
  const readers = existing?.readers ?? new Set<Listener>();
  readers.add(listener);
  if (!existing) {
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      clearTimeout(timer);
      request?.abort();
      if (document.hidden || !readers.size) return;
      const controller = request = new AbortController();
      const receivers = [...readers].map(reader => ({ reader, receive: reader.start() }));
      try {
        const rows = await client.codingSessions(controller.signal);
        if (!controller.signal.aborted) for (const { reader, receive } of receivers) if (readers.has(reader)) receive(rows);
      } catch (reason) {
        if (!controller.signal.aborted) for (const reader of readers) reader.error(reason);
      } finally {
        if (!controller.signal.aborted && readers.size) timer = setTimeout(poll, 2000);
      }
    };
    document.addEventListener('visibilitychange', poll);
    void poll();
    const stop = () => {
      if (readers.size) return;
      document.removeEventListener('visibilitychange', poll);
      clearTimeout(timer);
      request?.abort();
      feeds.delete(client);
    };
    feeds.set(client, { readers, stop });
  }
  return () => { readers.delete(listener); feeds.get(client)?.stop(); };
}
