import { useEffect, useRef, useState } from 'react';
import type { WorkDetail } from '@ghost/contract';
import { HostError } from '../host/client';
import { useHost } from '../host/context';
import type { HostStore } from '../host/store';

type DetailState = { detail: WorkDetail | null; notFound: boolean; loadError: string; reloading: boolean };
const initial: DetailState = { detail: null, notFound: false, loadError: '', reloading: false };

/** Both views read the same bundle. A late read must never bring back an old result or decision. */
export function watchWorkDetail(store: Pick<HostStore, 'client' | 'onLedgerEvent' | 'onStreamOpen'>, id: string, publish: (state: DetailState) => void) {
  let state = initial;
  let active: AbortController | undefined;
  let stopped = false;
  let tree = new Set([id]);
  const update = (next: DetailState) => { state = next; publish(next); };
  const reload = async () => {
    if (stopped) return;
    active?.abort();
    const request = active = new AbortController();
    // Coalesce a burst of events from one ledger transaction before starting I/O.
    await Promise.resolve();
    if (request.signal.aborted) return;
    if (state.loadError) update({ ...state, reloading: true });
    try {
      const detail = await store.client.work(id, request.signal);
      if (request.signal.aborted) return;
      tree = new Set([id, ...detail.ancestors.map(row => row.id), ...detail.children.map(row => row.id)]);
      update({ ...initial, detail });
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof HostError && error.code === 'not_found') update({ ...initial, notFound: true });
      else update({ ...state, reloading: false, loadError: error instanceof Error ? error.message : '맡긴 일을 읽지 못했습니다.' });
    }
  };

  const unsubscribe = store.onLedgerEvent(({ data }) => {
    const related = data.type === 'work' ? tree.has(data.work.id) || data.work.parentId === id
      : data.type === 'decision' ? data.decision.workId === id
        : data.type === 'effect' && data.effect.workId === id;
    if (related) void reload();
  });
  const disconnect = store.onStreamOpen(reload);
  void reload();
  return {
    reload,
    stop() { stopped = true; active?.abort(); unsubscribe(); disconnect(); },
  };
}

/** ThreadPanel and WorkDetailPage are keyed by Work ID. Leave the previous read mounted during recovery. */
export function useWorkDetail(id: string) {
  const { store } = useHost();
  const [state, setState] = useState(initial);
  const watcher = useRef<ReturnType<typeof watchWorkDetail> | null>(null);
  useEffect(() => {
    const current = watchWorkDetail(store, id, setState);
    watcher.current = current;
    return () => { current.stop(); watcher.current = null; };
  }, [store, id]);
  return { ...state, reload: () => watcher.current?.reload() };
}
