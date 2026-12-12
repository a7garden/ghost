import { useEffect, useRef, useState } from 'react';
import type { Live, LiveEvent, Message } from '@ghost/contract';
import { useHost } from '../host/context';
import type { HostStore } from '../host/store';

export type ConversationFeed = { messages: Message[]; before: string | null; live: Live | null };
const empty: ConversationFeed = { messages: [], before: null, live: null };

function applyFrame(feed: ConversationFeed, event: LiveEvent): ConversationFeed {
  if (event.type === 'live') return { ...feed, live: event.live };
  const { message } = event;
  const index = feed.messages.findIndex(item => item.id === message.id);
  const messages = index < 0 ? [...feed.messages, message] : feed.messages.map((item, at) => at === index ? message : item);
  return { ...feed, messages, live: message.role === 'user' ? feed.live : null };
}

/** Pi entry IDs, not timestamps, order a transcript. Never splice two pages across an unread gap. */
export function reconcilePage(current: ConversationFeed, page: ConversationFeed, liveChanged: boolean, through: number): ConversationFeed {
  const first = page.messages[0];
  const last = page.messages.at(-1);
  // A frame arriving during this request cannot prove continuity with the old page.
  const overlap = first && Number(first.id) <= through && page.before !== null ? current.messages.findIndex(item => item.id === first.id) : -1;
  const prefix = overlap > 0 ? current.messages.slice(0, overlap) : [];
  // A committed frame can arrive after the Host read the page but before the response reached us.
  const boundary = Math.max(through, Number(last?.id ?? -1));
  const tail = current.messages.filter(item => Number(item.id) > boundary);
  return {
    messages: [...prefix, ...page.messages, ...tail],
    before: overlap >= 0 ? current.before : page.before,
    live: liveChanged ? current.live : page.live,
  };
}

type FeedState = { feed: ConversationFeed; loading: boolean; olderLoading: boolean; error: string; olderError: string };
const initial = (loading: boolean): FeedState => ({ feed: empty, loading, olderLoading: false, error: '', olderError: '' });

/** Ledger replay restores state, not text. Read after the Host installs the live watcher on every connection. */
export function watchFeed(store: Pick<HostStore, 'client' | 'watchConversation' | 'onStreamOpen'>, id: string, publish: (state: FeedState) => void) {
  let state = initial(true);
  let latest: AbortController | undefined;
  let older: AbortController | undefined;
  let liveVersion = 0;
  const update = (patch: Partial<FeedState>) => { state = { ...state, ...patch }; publish(state); };
  const load = async (before?: string) => {
    const request = new AbortController();
    if (before) {
      if (state.olderLoading) return;
      older = request;
      update({ olderLoading: true });
    } else {
      latest?.abort();
      latest = request;
    }
    const version = liveVersion;
    const through = Number(state.feed.messages.at(-1)?.id ?? -1);
    try {
      const page = await store.client.conversation(id, before, 50, request.signal);
      if (request.signal.aborted) return;
      const { feed } = state;
      if (before) {
        if (feed.before !== before) return;
        const known = new Set(feed.messages.map(item => item.id));
        const messages = [...page.messages.filter(item => !known.has(item.id)), ...feed.messages];
        update({ feed: { ...feed, messages, before: page.before }, olderError: '' });
      } else {
        const next = reconcilePage(feed, page, version !== liveVersion, through);
        if (next.before !== feed.before) {
          older?.abort();
          update({ feed: next, error: '', olderError: '', olderLoading: false });
        } else update({ feed: next, error: '' });
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : '대화 기록을 읽지 못했습니다.';
      if (!request.signal.aborted) update(before ? { olderError: error } : { error });
    } finally {
      if (!request.signal.aborted) update(before ? { olderLoading: false } : { loading: false });
    }
  };

  const unwatch = store.watchConversation(id, event => {
    if (event.type === 'live' || event.message.role !== 'user') liveVersion++;
    update({ feed: applyFrame(state.feed, event) });
  });
  // Shared watchers need not reopen the stream. Don't block the first read on a slow or offline stream either.
  const fallback = setTimeout(() => void load(), 250);
  const refresh = () => { clearTimeout(fallback); void load(); };
  const loadOlder = () => { if (state.feed.before) void load(state.feed.before); };
  const unsubscribe = store.onStreamOpen(refresh);
  return {
    reload() { if (state.error || !state.olderError) refresh(); else loadOlder(); },
    loadOlder,
    stop() {
      clearTimeout(fallback);
      unsubscribe(); unwatch();
      latest?.abort(); older?.abort();
    },
  };
}

export function useConversationFeed(conversationId: string | null) {
  const { store } = useHost();
  const [state, setState] = useState(() => initial(conversationId !== null));
  const watcher = useRef<ReturnType<typeof watchFeed> | null>(null);
  useEffect(() => {
    setState(initial(conversationId !== null));
    if (!conversationId) return;
    const current = watchFeed(store, conversationId, setState);
    watcher.current = current;
    return () => { current.stop(); watcher.current = null; };
  }, [store, conversationId]);
  return { ...state, error: state.error || state.olderError, loadOlder: () => watcher.current?.loadOlder(), reload: () => watcher.current?.reload() };
}
