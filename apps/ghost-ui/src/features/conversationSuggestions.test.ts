import { expect, it } from 'vitest';
import { projectMentionQuery } from './conversationSuggestions';

it('finds project mentions at the caret anywhere in a draft', () => {
  expect(projectMentionQuery('#')).toEqual({ start: 0, end: 1, query: '' });
  expect(projectMentionQuery('먼저 #비행')).toEqual({ start: 3, end: 6, query: '비행' });
  expect(projectMentionQuery('먼저 #비행 뒤에', 6)).toEqual({ start: 3, end: 6, query: '비행' });
  expect(projectMentionQuery('hello#project')).toBeNull();
  expect(projectMentionQuery('#project ')).toBeNull();
  expect(projectMentionQuery('https://example.com/#anchor')).toBeNull();
});
