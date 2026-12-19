import { useMemo, useSyncExternalStore, type SetStateAction } from 'react';
import type { HostClient } from '../host/client';

// A session may move between project panes and a direct link during a send.
// Keep its text and send lock together in this window only. Files stay with the mounted composer.
function createDraft() {
  let snapshot = { text: '', pending: false };
  const listeners = new Set<() => void>();
  function update(next: typeof snapshot) {
    snapshot = next;
    for (const notify of listeners) notify();
  }
  return {
    subscribe(notify: () => void) { listeners.add(notify); return () => { listeners.delete(notify); }; },
    read: () => snapshot,
    setDraft(value: SetStateAction<string>) {
      update({ ...snapshot, text: typeof value === 'function' ? value(snapshot.text) : value });
    },
    setPending(pending: boolean) { update({ ...snapshot, pending }); },
  };
}

const windows = new WeakMap<HostClient, Map<string, ReturnType<typeof createDraft>>>();
export function useCodingDraft(client: HostClient, id?: string) {
  const entry = useMemo(() => {
    if (!id) return createDraft();
    let entries = windows.get(client);
    if (!entries) windows.set(client, entries = new Map());
    let draft = entries.get(id);
    if (!draft) entries.set(id, draft = createDraft());
    return draft;
  }, [client, id]);
  const { text, pending } = useSyncExternalStore(entry.subscribe, entry.read);
  return { draft: text, pending, setDraft: entry.setDraft, setPending: entry.setPending };
}
