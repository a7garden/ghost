import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GHOST_TOOLS, type Ghost } from '@ghost/contract';
import { HostProvider } from '../host/context';
import { GhostSheet, editFallbacks, settingsRoster, toggleSkill, toolGroups } from './GhostSettings';
import { toolLabels } from './toolLabels';

const ghost = (patch: Partial<Ghost> = {}): Ghost => ({
  id: 'g1', name: '연구원', persona: '', look: { avatarId: null }, model: null, isDefault: false, state: 'retired',
  tools: [], fallbacks: [], skills: [], attachments: [], deletedAt: null,
  directConversationId: 'conv-g1', createdAt: 1, updatedAt: 1, ...patch,
});
const model = (id: string) => ({ provider: 'p', model: id });

describe('fallback order edits', () => {
  it('reorders and removes only the addressed step without mutating the saved order', () => {
    const saved = [model('a'), model('b'), model('c')];
    const moved = editFallbacks(saved, { kind: 'move', index: 2, delta: -1 });
    expect(moved.map(ref => ref.model)).toEqual(['a', 'c', 'b']);
    expect(editFallbacks(moved, { kind: 'remove', index: 1 }).map(ref => ref.model)).toEqual(['a', 'b']);
    expect(saved.map(ref => ref.model)).toEqual(['a', 'b', 'c']);
  });

  it('cannot add a fourth step or move beyond either end', () => {
    const saved = [model('a'), model('b'), model('c')];
    expect(editFallbacks(saved, { kind: 'add', model: model('d') })).toEqual(saved);
    expect(editFallbacks(saved, { kind: 'move', index: 0, delta: -1 })).toEqual(saved);
    expect(editFallbacks(saved, { kind: 'move', index: 2, delta: 1 })).toEqual(saved);
    expect(editFallbacks(saved, { kind: 'replace', index: -1, model: model('d') })).toEqual(saved);
  });
});

describe('skill selection', () => {
  it('keeps selection unique and preserves other skills when one is removed', () => {
    const saved = ['pdf', 'web'];
    expect(toggleSkill(saved, 'web', true)).toEqual(['pdf', 'web']);
    expect(toggleSkill(saved, 'pdf', false)).toEqual(['web']);
    expect(saved).toEqual(['pdf', 'web']);
  });
});

describe('tool groups', () => {
  it('covers every contract tool, so none falls to 기타', () => {
    const grouped = toolGroups.flatMap(group => [...group.tools]);
    expect([...grouped].sort()).toEqual(GHOST_TOOLS.filter(tool => tool !== 'ghost_list').sort());
    expect(GHOST_TOOLS.every(tool => Boolean(toolLabels[tool]))).toBe(true);
  });
});

describe('single Ghost settings', () => {
  it('does not expose historical identities as configuration targets', () => {
    const roster = settingsRoster([
      ghost({ id: 'gone', deletedAt: 3 }),
      ghost({ id: 'newer', state: 'active', createdAt: 5 }),
      ghost({ id: 'main', isDefault: true, state: 'active', createdAt: 3 }),
      ghost({ id: 'retired', createdAt: 2 }),
    ]);
    expect(roster.map(item => item.id)).toEqual(['main']);
  });
});

describe('GhostSheet contextual navigation', () => {
  it('keeps the overview about the Ghost and links to each detailed editor', () => {
    const markup = renderToStaticMarkup(createElement(HostProvider, null, createElement(GhostSheet, {
      ghost: ghost({ name: '분석가', persona: '긴 페르소나 본문', model: model('Alpha'), tools: ['read', 'write', 'mcp.custom.*' as Ghost['tools'][number]] }),
      navigate() {}, onChat() {},
    })));
    const personaIndex = markup.indexOf('>사용자 지침</h3>');
    const navIndex = markup.indexOf('aria-label="Ghost 세부 설정"');
    expect(personaIndex).toBeGreaterThan(-1);
    expect(navIndex).toBeGreaterThan(personaIndex);
    for (const detail of ['model', 'access', 'memory', 'attachments']) expect(markup).toContain(`detail=${detail}`);
    expect(markup).toContain('>Alpha</small>');
    expect(markup).toContain('스스로 일하기');
    expect(markup).not.toContain('기억 파일을 불러오는 중');
    expect(markup).not.toContain('파일 읽기');
    expect(markup).not.toContain('대체 모델 추가');
    expect(markup).not.toMatch(/>메인<|Ghost 제거|패키지/);
  });
});
