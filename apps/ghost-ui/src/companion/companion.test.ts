import type { Ghost } from '@ghost/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { companionPins } from './Avatar';
import { COMPANION_KEY, readCompanionPreferences, saveCompanionPreferences } from './preferences';
import { companionShellState, selectCompanionChat } from './transport';

const ghost = (id: string, options: Partial<Ghost> = {}): Ghost => ({
  id, name: id, persona: '', look: { avatarId: null }, model: null, isDefault: false, state: 'active',
  tools: [], fallbacks: [], skills: [], attachments: [], deletedAt: null,
  directConversationId: `direct-${id}`, createdAt: 1, updatedAt: 1, ...options,
});
const main = ghost('main', { isDefault: true });
const writer = ghost('writer');
const targetKey = 'ghost-overlay:target';

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: saved.set.bind(saved) });
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the chosen Ghost on upgrade and retains deselection after saving', () => {
  localStorage.setItem(COMPANION_KEY, '{"enabled":true,"ghostId":"writer","size":"l","bubble":false}');
  const migrated = readCompanionPreferences();
  expect(companionPins([main, writer], migrated.ghostIds).visible).toEqual([writer]);
  saveCompanionPreferences({ ...migrated, ghostIds: ['writer', 'main'] });
  expect(companionPins([main, writer], readCompanionPreferences().ghostIds).visible).toEqual([main, writer]);
  saveCompanionPreferences({ ...migrated, ghostIds: ['main'] });
  expect(readCompanionPreferences()).toEqual({ enabled: true, ghostIds: ['main'], size: 'l', bubble: false });
});

it('follows main by default, falls back without reselecting it, and ignores retired or deleted pins', () => {
  const retired = ghost('retired', { state: 'retired' });
  const deleted = ghost('deleted', { deletedAt: 2 });
  const ghosts = [writer, retired, main, deleted];
  expect(companionPins(ghosts, readCompanionPreferences().ghostIds).selected).toEqual([main]);
  expect(companionPins(ghosts, ['retired', 'deleted', 'writer']).visible).toEqual([writer]);
  for (const pins of [[], ['retired', 'deleted']]) {
    const fallback = companionPins(ghosts, pins);
    expect(fallback.selected).toEqual([]);
    expect(fallback.visible).toEqual([main]);
  }
});

it('switches the warm overlay to the clicked Ghost’s default thread and drops stale targets', () => {
  localStorage.setItem(targetKey, '{"ghostId":"writer","conversationId":"project-thread"}');
  selectCompanionChat([main, writer], 'main');
  expect(JSON.parse(localStorage.getItem(targetKey)!)).toEqual({ ghostId: 'main', conversationId: 'direct-main' });
  selectCompanionChat([main, writer], 'writer');
  expect(JSON.parse(localStorage.getItem(targetKey)!)).toEqual({ ghostId: 'writer', conversationId: 'direct-writer' });
  selectCompanionChat([main]);
  expect(JSON.parse(localStorage.getItem(targetKey)!)).toEqual({ ghostId: 'main', conversationId: 'direct-main' });
  expect(selectCompanionChat([main], 'writer')).toBeUndefined();
  expect(JSON.parse(localStorage.getItem(targetKey)!)).toEqual({ ghostId: 'main', conversationId: 'direct-main' });
});

it('falls back to one pin on an enabled legacy shell without mistaking enabled for capability', async () => {
  vi.stubGlobal('navigator', { userAgent: 'Macintosh' });
  const desktop = { invoke: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce({ enabled: false, multiPin: true }) };
  vi.stubGlobal('window', { __TAURI_INTERNALS__: desktop });
  await expect(companionShellState()).resolves.toEqual({ enabled: true, multiPin: false });
  await expect(companionShellState()).resolves.toEqual({ enabled: false, multiPin: true });
});
