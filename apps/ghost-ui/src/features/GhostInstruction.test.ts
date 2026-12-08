import { expect, test } from 'vitest';
import { instructionExcerpt } from './GhostInstruction';

test('the first nonempty line is an excerpt, without changing a complete first line', () => {
  expect(instructionExcerpt('\n\n결론 먼저.\r\n\r\n다음 줄은 원문에서 읽습니다.')).toEqual({ text: '결론 먼저.', shortened: true });
  expect(instructionExcerpt('  한 줄만 있습니다.\n')).toEqual({ text: '한 줄만 있습니다.', shortened: false });
  expect(instructionExcerpt('')).toEqual({ text: '', shortened: false });
});

test('an unbroken line is bounded without cutting a surrogate pair', () => {
  expect(instructionExcerpt('글'.repeat(119) + '👻끝')).toEqual({ text: '글'.repeat(119) + '👻…', shortened: true });
});
