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
  expect(markup).toContain('전체 맡긴 일');
  expect(markup).not.toContain('담당 Ghost');
  expect(markup).not.toContain('지난 기록 확인');
  expect(markup).not.toMatch(/<form[^>]+aria-label="일 맡기기"/);
});
