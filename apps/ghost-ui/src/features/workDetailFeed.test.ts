import { expect, it, vi } from 'vitest';
import type { LedgerEvent, Work, WorkDetail } from '@ghost/contract';
import { HostClient, HostError } from '../host/client';
import { HostStore } from '../host/store';
import { watchWorkDetail } from './workDetailFeed';

it('tracks new children during the first read, supersedes stale responses and recovers on reconnect', async () => {
  const client = new HostClient();
  const store = new HostStore(client, null);
  let open!: () => void;
  let emit!: (event: LedgerEvent) => void;
  vi.spyOn(store, 'onStreamOpen').mockImplementation(fn => { open = fn; return () => {}; });
  vi.spyOn(store, 'onLedgerEvent').mockImplementation(fn => { emit = fn; return () => {}; });
  const child = { id: 'child', parentId: 'root' } as Work;
  const latest: WorkDetail = { work: { id: 'root', state: 'done' } as Work, ancestors: [], children: [child],
    decisions: [], effects: [], artifacts: [], codingRuns: [] };
  const slow = Promise.withResolvers<WorkDetail>();
  const read = vi.spyOn(client, 'work').mockReturnValueOnce(slow.promise).mockResolvedValueOnce(latest)
    .mockRejectedValueOnce(new HostError('network', '연결 끊김')).mockResolvedValueOnce(latest);
  const publish = vi.fn();
  const watcher = watchWorkDetail(store, 'root', publish);
  try {
    await Promise.resolve();
    emit({ seq: 1, at: 1, data: { type: 'work', work: child } });
    await vi.waitFor(() => expect(publish.mock.lastCall?.[0].detail).toBe(latest));
    slow.resolve({ ...latest, children: [] });
    await slow.promise;
    expect(read.mock.calls[0]![1]?.aborted).toBe(true);
    expect(publish.mock.lastCall![0].detail).toBe(latest);
    emit({ seq: 2, at: 2, data: { type: 'work', work: { ...child, parentId: 'other', id: 'other-child' } } });
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    await watcher.reload();
    expect(publish.mock.lastCall![0]).toMatchObject({ detail: latest, notFound: false, loadError: '연결 끊김' });
    open();
    await vi.waitFor(() => expect(publish.mock.lastCall![0].loadError).toBe(''));
  } finally { watcher.stop(); }
});
