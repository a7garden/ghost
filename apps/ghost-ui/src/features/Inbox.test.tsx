import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Decision, Ghost, State } from '@ghost/contract';
import { HostProvider } from '../host/context';
import { InboxView } from './Inbox';
import { deferDecision, undeferDecision } from './decisionQueue';

const decision = (patch: Partial<Decision>): Decision => ({
  id: 'd', kind: 'question', ghostId: 'mate', conversationId: 'c1', workId: null, effectId: null,
  title: '질문', detail: '자세한 근거', options: ['A', 'B'], proposal: null, state: 'pending', answer: null, createdAt: Date.now() - 1000, resolvedAt: null, ...patch,
});
const ghost = (id: string, isDefault: boolean) => ({ id, name: id === 'main' ? '메인' : '메이트', isDefault, state: 'active', deletedAt: null }) as unknown as Ghost;

const state = {
  ghosts: [ghost('main', true), ghost('mate', false)], works: [], notifications: [],
  conversations: [{ id: 'c1', ghostId: 'mate', kind: 'direct', workId: null, title: '검토', model: null, busy: false, createdAt: 1, lastActivityAt: 1, scopeId: 's1' }],
  scopes: [{ id: 's1', name: '제품 검토' }],
  settings: { approvals: { autoMinutes: 30, delegate: 'reversible' } },
  decisions: [
    decision({ id: 'quick', title: '어느 쪽으로 할까요?', proposal: { review: { recommend: 'answer', answer: 'A', expiresAt: null } } }),
    decision({ id: 'owner', kind: 'approve_effect', title: '메일 보내기 승인', options: [], createdAt: Date.now() }),
    decision({ id: 'handed', title: '맡긴 질문', proposal: { review: { recommend: 'answer', answer: 'B', expiresAt: null, delegatedAt: 3 } }, createdAt: 3 }),
  ],
} as unknown as State;

it('gives the activity news shortcut a target even before the first notification', () => {
  const markup = renderToStaticMarkup(createElement(HostProvider, null, createElement(InboxView, {
    state, navigate() {}, focusDecisionId: null, focusNews: true,
  })));
  expect(markup).toContain('id="inbox-news"');
  expect(markup).toContain('아직 소식이 없습니다.');
});

const render = (focus: string | null = null) => renderToStaticMarkup(createElement(HostProvider, null, createElement(InboxView, { state, navigate() {}, focusDecisionId: focus })));

it('shows one actionable card and its progress without delegating owner decisions', () => {
  const markup = render();
  expect(markup).toContain('data-recommended="true"');
  expect(markup).toContain('제품 검토');
  expect(markup).not.toContain('메인에게 맡기기');
  expect(markup).toContain('나중에');
  expect(markup).toContain('어느 쪽으로 할까요?');
  expect(markup).toContain('메일 보내기 승인');
  expect(markup).toContain('aria-label="확인 요청 목록"');
  expect(markup).toContain('href="#/ghosts/mate?conversation=c1"');
  expect(markup).toContain('aria-current="true"');
  expect(markup).not.toContain('id="queue-card-owner"');
  expect(markup).not.toContain('맡긴 질문');
  expect(markup).toContain('2건 중 1번째');
  expect(markup).not.toContain('data-inbox-kind="handed-over"');
  expect(markup).toContain('자세한 근거');
});

it('keeps week-old requests accessible without selecting them or offering batch approval', () => {
  const old = decision({ id: 'old', createdAt: Date.now() - 8 * 86_400_000, title: '이전 검토 요청' });
  const render = (focusDecisionId: string | null) => renderToStaticMarkup(createElement(HostProvider, null, createElement(InboxView, {
    state: { ...state, decisions: [old] }, navigate() {}, focusDecisionId,
  })));
  expect(render(null)).toContain('7일 지난 요청');
  expect(render(null)).not.toContain('id="queue-card-old"');
  expect(render('old')).toContain('id="queue-card-old"');
});

it('names past actions by their actual consequence and links a direct answer back to its chat', () => {
  const history = [
    decision({ id: 'accepted', kind: 'accept_result', state: 'approved', workId: 'w' }),
    decision({ id: 'revise', kind: 'accept_result', state: 'denied', workId: 'w' }),
    decision({ id: 'effect', kind: 'approve_effect', state: 'approved', workId: 'w' }),
    decision({ id: 'answer', title: '어떤 기준인가요?', state: 'answered', answer: '접근성' }),
  ];
  const markup = renderToStaticMarkup(createElement(HostProvider, null, createElement(InboxView, {
    state: { ...state, decisions: history }, navigate() {}, focusDecisionId: null,
  })));
  expect(markup).toContain('결과 수용');
  expect(markup).toContain('수정 요청');
  expect(markup).toContain('실행 승인');
  expect(markup).not.toContain('승인됨');
  expect(markup).toMatch(/<button [^>]*data-inbox-kind="settled"[^>]*>(?:(?!<\/button>).)*어떤 기준인가요\?/);
});

it('leaves a deferred recommendation out of the batch until it is restored', () => {
  deferDecision('quick');
  try {
    const markup = render();
    expect(markup).toContain('id="queue-card-owner"');
    expect(markup).toContain('id="queue-later"');
    expect(markup).not.toContain('추천대로 처리');
    expect(render('quick')).toContain('지금 보기');
  } finally { undeferDecision('quick'); }
  expect(render()).toContain('추천대로 처리 1');
});

it('opens the exact deep-linked decision instead of the first card', () => {
  const markup = render('owner');
  expect(markup).toContain('id="queue-card-owner"');
  expect(markup).toContain('2건 중 2번째');
  expect(markup).not.toContain('id="queue-card-quick"');
});

it('does not substitute an actionable pending decision for a stale deep link', () => {
  const markup = render('missing');
  expect(markup).toContain('이 결정을 확인할 수 없습니다.');
  expect(markup).toContain('확인 요청으로 돌아가기');
  expect(markup).not.toContain('data-deck-card');
});

it('shows the automatic deadline and keeps results out of the bulk recommendation', () => {
  const due = {
    ...state,
    decisions: [
      decision({ id: 'due', title: '곧 정해질 질문', proposal: { review: { recommend: 'answer', answer: 'A', expiresAt: Date.now() + 12 * 60_000 - 5_000 } } }),
      decision({ id: 'result', kind: 'accept_result', title: '결과 확인: R', options: [], workId: 'w1',
        proposal: { result: { summary: '보고', artifacts: [] }, criteria: '기준', review: { recommend: 'approve', expiresAt: null } } }),
    ],
  } as unknown as State;
  const markup = renderToStaticMarkup(createElement(HostProvider, null, createElement(InboxView, { state: due, navigate() {}, focusDecisionId: null })));
  expect(markup).toContain('답이 없으면 12분 뒤');
  expect(markup).toContain('추천대로 처리 1');
  expect(markup).toContain('결과 확인: R');
  expect(markup).not.toContain('id="queue-card-result"');
  expect(markup).not.toContain('결과 수용');
});

it('keeps an old decision notice without asking again after it was processed', () => {
  const notice = { id: 'notice', kind: 'decision' as const, ghostId: 'mate', conversationId: 'c1', workId: null,
    decisionId: 'd', title: '결과 확인: 회의 메모', body: '회의 메모를 확인해 주세요.', createdAt: Date.now(), readAt: null };
  const renderNotice = (status: Decision['state']) => renderToStaticMarkup(createElement(HostProvider, null,
    createElement(InboxView, { state: { ...state, notifications: [notice], decisions: [decision({ state: status })] },
      navigate() {}, focusDecisionId: null }))).match(/data-inbox-kind="notification"[^]*?<\/button>/)?.[0];
  expect(renderNotice('pending')).toBeUndefined();
  const approved = renderNotice('approved');
  expect(approved).toContain('결과 확인: 회의 메모');
  expect(approved).toContain('처리됨');
  expect(approved).not.toContain('확인 필요');
});
