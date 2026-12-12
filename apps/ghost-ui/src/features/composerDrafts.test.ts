import { expect, it, vi } from 'vitest';
import { ComposerDrafts, type DraftValues } from './composerDrafts';

const draft: DraftValues = {
  text: '요약', mode: 'work', criteria: '한 줄', deadline: '', slot: '', retrySlot: '', laterAt: null, scopeIds: ['project'],
};
const work = { type: 'work.create', title: '요약', brief: '요약', originConversationId: 'c' } as const;

it('a remount observes an in-flight dispatch without posting it again or reviving a sent draft', async () => {
  const drafts = new ComposerDrafts();
  const send = vi.fn().mockResolvedValue({ workId: 'w' });
  drafts.remember('c', draft);
  drafts.remember('other', { ...draft, text: '다른 대화' });
  const pending = drafts.submit({ send }, 'c', work);
  drafts.remember('c', draft);
  expect(drafts.get('c')?.pending).toBe(pending);
  expect(drafts.submit({ send }, 'c', work)).toBe(pending);
  expect(send).toHaveBeenCalledTimes(1);
  await pending;
  expect(drafts.get('c')).toBeUndefined();
  expect(drafts.get('other')?.text).toBe('다른 대화');
});

it('keeps the request ID on an identical retry but never for changed instructions', async () => {
  const drafts = new ComposerDrafts();
  const send = vi.fn().mockRejectedValue(new Error('lost response'));
  drafts.remember('c', draft);
  await expect(drafts.submit({ send }, 'c', work)).rejects.toThrow('lost response');
  expect(drafts.get('c')).toMatchObject(draft);
  drafts.remember('c', draft);
  await expect(drafts.submit({ send }, 'c', work)).rejects.toThrow();
  drafts.remember('c', { ...draft, text: '다른 요청' });
  await expect(drafts.submit({ send }, 'c', { ...work, brief: '다른 요청' })).rejects.toThrow();
  const ids = send.mock.calls.map(call => call[1]);
  expect(ids[0]).toBeTruthy();
  expect(ids[0]).toBe(ids[1]);
  expect(ids[1]).not.toBe(ids[2]);
});

it('keeps scheduled time only in the current window and drops the cleared draft', () => {
  const drafts = new ComposerDrafts();
  drafts.remember('c', { ...draft, mode: 'later', laterAt: 100, scopeIds: [] });
  expect(drafts.get('c')?.laterAt).toBe(100);
  expect(new ComposerDrafts().get('c')).toBeUndefined();
  drafts.remember('c', { ...draft, text: '', criteria: '', mode: 'talk', scopeIds: [] });
  expect(drafts.get('c')).toBeUndefined();
});
