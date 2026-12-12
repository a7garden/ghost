import { expect, it } from 'vitest';
import type { State } from '@ghost/contract';
import { conversationDirectory, conversationWorks, originConversation } from './conversationThreads';

const state = {
  ghosts: [{ id: 'g', name: 'Ghost', isDefault: true, directConversationId: 'main' }],
  scopes: [{ id: 'p', name: '촬영' }],
  conversations: [
    { id: 'main', title: 'Ghost', kind: 'direct', ghostId: 'g', lastActivityAt: 0 },
    { id: 'a/b', title: '준비', kind: 'direct', ghostId: 'g', scopeId: 'p', lastActivityAt: 10 },
    { id: 'other', title: '별도', kind: 'direct', ghostId: 'g', scopeId: 'p', lastActivityAt: 5 },
    { id: 'inner', title: '실행', kind: 'work', ghostId: 'g' },
  ],
  works: [
    { id: 'w', originConversationId: 'a/b', scopeId: 'p', state: 'running' },
    { id: 'child', parentId: 'w', rootId: 'w', originConversationId: 'inner', scopeId: 'p', state: 'waiting' },
    { id: 'elsewhere', originConversationId: 'other', scopeId: 'p', state: 'done' },
  ],
  decisions: [{ id: 'd', state: 'pending', workId: 'child', conversationId: 'inner' }],
} as unknown as State;

it('traces delegated work to its owning conversation, not every chat in that project', () => {
  expect(conversationWorks(state.works, 'a/b', 'p').map(row => row.id)).toEqual(['w', 'child']);
  expect(conversationWorks(state.works, 'a/b', 'other')).toEqual([]);
  expect(originConversation(state, state.works[1]!)?.id).toBe('a/b');
  expect(originConversation({ ...state, works: [] }, state.works[1]!, [state.works[0]!])?.id).toBe('a/b');
  const noQuestions = { ...state, decisions: [] };
  expect(conversationDirectory(noQuestions)[0]?.status).toBe('진행 중');
  const blocked = state.works.map(row => row.id === 'child' ? { ...row, state: 'blocked' as const } : row);
  expect(conversationDirectory({ ...noQuestions, works: blocked })[0]?.status).toBe('확인 필요');
  expect(conversationDirectory(state).map(({ name, status, path }) => [name, status, path])).toEqual([
    ['준비', '확인 필요', '/?conversation=a%2Fb'],
    ['별도', null, '/?conversation=other'],
    ['기본 대화', null, '/'],
  ]);
});
