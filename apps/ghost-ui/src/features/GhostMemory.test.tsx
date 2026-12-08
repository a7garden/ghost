import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Ghost, MemoryFile } from '@ghost/contract';
import { HostProvider } from '../host/context';
import { GhostMemory, matchingMemoryFiles } from './GhostMemory';

it('matches decomposed Hangul, filename and body together and sorts without changing the stored order', () => {
  const older = { path: '/me/회의.md', content: 'Aurora 마감', updatedAt: 1 } as MemoryFile;
  const newer = { path: '/me/프로젝트/회의.md', content: 'aurora 다음 점검', updatedAt: 2 } as MemoryFile;
  const other = { path: '/me/보고서.md', content: 'Aurora 마감', updatedAt: 3 } as MemoryFile;
  const files = [older, newer, other];
  expect(matchingMemoryFiles(files, '회의 AURORA'.normalize('NFD'))).toEqual([newer, older]);
  expect(matchingMemoryFiles(files, '   ')).toEqual([other, newer, older]);
  expect(files).toEqual([older, newer, other]);
});

it('waits for the first read instead of reporting an empty memory', () => {
  const markup = renderToStaticMarkup(createElement(HostProvider, null,
    createElement(GhostMemory, { ghost: { id: 'g1', name: '연구원', state: 'active' } as Ghost })));
  expect(markup).toContain('role="status"');
  expect(markup).toContain('기억 파일을 불러오는 중…');
  expect(markup).not.toContain('아직 저장된 기억이 없습니다');
  expect(markup).not.toContain('아직 정리 기록이 없습니다');
});
