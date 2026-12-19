import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { State } from '@ghost/contract';
import { HostProvider } from '../host/context';
import { WorkView } from './WorkViews';

it('preserves an old filtered link without offering an assignee picker', () => {
  const state = {
    ghosts: [
      { id: 'main', name: '도우미', isDefault: true, state: 'active', deletedAt: null },
      { id: 'research', name: '연구원', isDefault: false, state: 'active', deletedAt: null },
    ],
    works: [{ id: 'w1', ghostId: 'main', title: '지난 기록 확인' }],
    decisions: [],
    scopes: [],
  } as unknown as State;
  const markup = renderToStaticMarkup(createElement(HostProvider, null, createElement(WorkView, {
    state, filterGhostId: 'research', navigate() {},
  })));
  expect(markup).toContain('맡긴 일이 없습니다.');
  expect(markup).toContain('전체 활동');
  expect(markup).not.toContain('담당 Ghost');
  expect(markup).not.toContain('지난 기록 확인');
  expect(markup).not.toMatch(/<form[^>]+aria-label="일 맡기기"/);
});

it('keeps standalone requests reachable without opening a new brief or counting old requests as new', () => {
  const show = (createdAt: number) => renderToStaticMarkup(createElement(HostProvider, null, createElement(WorkView, {
    state: { ghosts: [{ id: 'g', isDefault: true, deletedAt: null }], scopes: [], works: [],
      decisions: [{ state: 'pending', createdAt }] } as unknown as State, filterGhostId: null, navigate() {},
  })));
  const html = show(Date.now());
  expect(html).toContain('확인 요청 1건');
  expect(html).toContain('href="#/inbox?news=1"');
  expect(html).toContain('href="#/settings?tab=activities"');
  expect(html).not.toContain('<form');
  expect(show(1)).toContain('이전 요청 1건');
});

it('shows the decision needed on live work and counts only pending owner requests', () => {
  const render = (kinds: string[]) => {
    const state = {
      ghosts: [], scopes: [],
      works: [{ id: 'w1', ghostId: 'main', title: '기록 정리', state: 'waiting', updatedAt: Date.now() }],
      decisions: [
        { state: 'approved', kind: 'question', workId: 'w1' },
        { state: 'pending', kind: 'question', workId: null, createdAt: Date.now() },
        ...kinds.map(kind => ({ state: 'pending', createdAt: Date.now(), kind, workId: 'w1' })),
      ],
    } as unknown as State;
    return renderToStaticMarkup(createElement(HostProvider, null, createElement(WorkView, {
      state, filterGhostId: null, navigate() {},
    })));
  };
  expect(render(['accept_result'])).toContain('결과 확인');
  const mixed = render(['question', 'approve_effect']);
  expect(mixed).toContain('확인 요청 3건');
  expect(mixed).toContain('작업 관련 2건 · 그 외 1건');
  expect(mixed).toContain('작업 1개');
  expect(mixed).toContain('확인 요청 2건');
});
