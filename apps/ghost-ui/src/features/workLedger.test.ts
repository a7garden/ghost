import { expect, it } from 'vitest';
import type { Work } from '@ghost/contract';
import { searchKey } from '../components/LedgerSearch';
import { ledgerGroup, ledgerMatch } from './workLedger';

const work = {
  id: 'w', state: 'done', title: '회의 정리', brief: '팀별 다음 단계',
  result: { summary: '확정한 일정', artifacts: [{ name: '마감일.PDF' }] },
} as Work;

it('shows why a Work matched, including decomposed filenames and a passage late in the brief', () => {
  const match = (term: string) => ledgerMatch(work, '자료실', searchKey(term))?.preview;
  expect(match('회 의정리')).toBe('확정한 일정');
  expect(match('자료 실')).toBe('확정한 일정');
  expect(match('확정한')).toBe('확정한 일정');
  expect(match('마감일.pdf'.normalize('NFD'))).toBe('마감일.PDF');
  expect(match('팀별')).toBe('팀별 다음 단계');
  expect(match('없음')).toBeUndefined();
  const brief = '기록 '.repeat(80) + '다시 만날 날짜';
  expect(ledgerMatch({ ...work, brief }, undefined, '만날')?.preview).toMatch(/^….{0,36}만날 날짜$/);
});

it('never presents a superseded result while revising', () => {
  const revising = { ...work, state: 'running', verdict: { outcome: 'revise' } } as Work;
  expect(ledgerMatch(revising, undefined, '')?.preview).toBe(work.brief);
  expect(ledgerMatch(revising, undefined, '확정한')).toBeNull();
  expect(ledgerMatch(revising, undefined, '마감일')).toBeNull();
});

it('distinguishes blocked work, a request for the owner, ongoing execution and a settled record', () => {
  expect(ledgerGroup(work, new Set(['w']))).toBe('끝난 일');
  expect(ledgerGroup({ ...work, state: 'blocked' }, new Set())).toBe('대기 중');
  expect(ledgerGroup({ ...work, state: 'waiting' }, new Set())).toBe('대기 중');
  expect(ledgerGroup({ ...work, state: 'queued' }, new Set())).toBe('대기 중');
  expect(ledgerGroup({ ...work, state: 'blocked' }, new Set(['w']))).toBe('내 응답 대기');
  expect(ledgerGroup({ ...work, state: 'running' }, new Set(['w']))).toBe('내 응답 대기');
  expect(ledgerGroup({ ...work, state: 'verifying' }, new Set())).toBe('진행 중');
});
