import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Ghost } from '@ghost/contract';
import { HostProvider } from '../host/context';
import { GhostMemory } from './GhostMemory';

it('waits for the first read instead of reporting an empty memory', () => {
  const markup = renderToStaticMarkup(createElement(HostProvider, null,
    createElement(GhostMemory, { ghost: { id: 'g1', name: '연구원', state: 'active' } as Ghost })));
  expect(markup).toContain('role="status"');
  expect(markup).toContain('기억 파일을 불러오는 중…');
  expect(markup).not.toContain('아직 기억 파일이 없습니다');
  expect(markup).not.toContain('아직 정리 기록이 없습니다');
});
