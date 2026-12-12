import { expect, it, vi } from 'vitest';
import type { ConversationPage, LiveEvent, Message } from '@ghost/contract';
import { HostClient } from '../host/client';
import { HostStore } from '../host/store';
import { reconcilePage, watchFeed, type ConversationFeed } from './conversationFeed';

const message = (id: number) => ({ id: String(id), role: 'assistant', conversationId: 'c', text: String(id) } as Message);
const page = (ids: number[], before: string | null = null) => ({ messages: ids.map(message), before, live: null } as ConversationPage);
const ids = (feed: ConversationFeed) => feed.messages.map(item => item.id);

it('keeps previously loaded history across overlap, but uses the new cursor when a whole page was missed', () => {
  const old = page([2, 4, 5], '2');
  const joined = reconcilePage(old, page([4, 5, 7], '4'), false, 5);
  expect(ids(joined)).toEqual(['2', '4', '5', '7']);
  expect(joined.before).toBe('2');
  const gap = reconcilePage(old, page([25, 27], '25'), false, 5);
  expect(ids(gap)).toEqual(['25', '27']);
  expect(gap.before).toBe('25');
  expect(ids(reconcilePage(page([2, 4, 25], '2'), page([25, 27], '25'), false, 4))).toEqual(['25', '27']);
  expect(ids(reconcilePage(page([2, 4, 9]), page([]), false, 4))).toEqual(['9']);
});

it('retries the failed older cursor even if a newer transcript refresh succeeded', async () => {
  const client = new HostClient();
  const store = new HostStore(client, null);
  let open!: () => void;
  vi.spyOn(store, 'onStreamOpen').mockImplementation(fn => { open = fn; return () => {}; });
  const recent = page([7, 8], '7');
  const read = vi.spyOn(client, 'conversation').mockResolvedValueOnce(recent)
    .mockRejectedValueOnce(new Error('이전 기록 읽기 실패')).mockResolvedValueOnce(recent).mockResolvedValueOnce(page([4, 5]));
  const publish = vi.fn();
  const watcher = watchFeed(store, 'c', publish);
  try {
    open();
    await Promise.resolve();
    watcher.loadOlder();
    await Promise.resolve();
    expect(publish.mock.lastCall?.[0].olderError).toBe('이전 기록 읽기 실패');
    open();
    await Promise.resolve();
    watcher.reload();
    await Promise.resolve();
    expect(read.mock.calls.map(call => call[1])).toEqual([undefined, '7', undefined, '7']);
    expect(ids(publish.mock.lastCall![0].feed)).toEqual(['4', '5', '7', '8']);
    expect(publish.mock.lastCall![0].olderError).toBe('');
  } finally { watcher.stop(); }
});

it('recovers missed messages without losing concurrent frames, duplicating an older page, or reviving an old stream', async () => {
  const client = new HostClient();
  const store = new HostStore(client, null);
  let open!: () => void;
  let emit!: (event: LiveEvent) => void;
  vi.spyOn(store, 'onStreamOpen').mockImplementation(fn => { open = fn; return () => {}; });
  vi.spyOn(store, 'watchConversation').mockImplementation((_id, fn) => { emit = fn; return () => {}; });
  const slow = Promise.withResolvers<ConversationPage>();
  const first = page([8, 9], '8');
  const read = vi.spyOn(client, 'conversation').mockResolvedValueOnce(first)
    .mockImplementationOnce(() => slow.promise).mockResolvedValueOnce(page([6, 8])).mockResolvedValueOnce(page([9, 10], '9'));
  const publish = vi.fn();
  const watcher = watchFeed(store, 'c', publish);
  const current = (): ConversationFeed => publish.mock.lastCall![0].feed;
  try {
    open();
    await vi.waitFor(() => expect(current().messages).toHaveLength(2));
    open();
    watcher.loadOlder();
    watcher.loadOlder();
    await vi.waitFor(() => expect(ids(current())).toEqual(['6', '8', '9']));
    expect(read).toHaveBeenCalledTimes(3);
    open();
    emit({ type: 'message', message: message(11) });
    const live = { conversationId: 'c', running: true, partial: '다음 답변', tools: [] };
    emit({ type: 'live', live });
    await vi.waitFor(() => expect(ids(current())).toEqual(['6', '8', '9', '10', '11']));
    slow.resolve(first);
    await slow.promise;
    expect(read.mock.calls[1]![3]?.aborted).toBe(true);
    expect(current().before).toBeNull();
    expect(current().live).toEqual(live);
    expect(ids(current())).toEqual(['6', '8', '9', '10', '11']);
  } finally { watcher.stop(); }
});
