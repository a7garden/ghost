import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_WORKSPACE_DEPTH, MAX_WORKSPACE_PANES, MAX_WORKSPACE_TABS, createTab, panes, placeWorkspaceTab, readSavedWorkspace, readWorkspace, removePane, resizeSplit, splitPane, writeWorkspace, type Layout, type Pane } from './projectWorkspaceLayout';

// These tests pin the stored shape too: versioned JSON under a per-project key, tree and ratios intact.
const key = (scopeId: string) => `ghost.project.workspace:${scopeId}`;

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, value: string) => { items.set(k, value); },
    removeItem: (k: string) => { items.delete(k); },
    items,
  };
}

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

const pane = (id: string, conversationId: string | null = 'chat-1'): Pane => ({ kind: 'pane', id, conversationId });
const split = (id: string, first: Layout, second: Layout, axis: 'horizontal' | 'vertical' = 'horizontal', ratio = 0.5): Layout =>
  ({ kind: 'split', id, axis, ratio, first, second });
const splitOf = (root: Layout) => {
  if (root.kind !== 'split') throw new Error('expected a split root');
  return root;
};

describe('project workspace layout', () => {
  it('creates a tab focused on its bound conversation', () => {
    const tab = createTab('chat-a', '대화');
    expect(tab.root).toMatchObject({ kind: 'pane', conversationId: 'chat-a' });
    expect(tab.focusedPaneId).toBe((tab.root as Pane).id);
    expect(tab.id).not.toBe(tab.focusedPaneId);
    expect(createTab('chat-a', '대화').id).not.toBe(tab.id);
  });

  it('splits in the asked direction: left and right nest horizontally, up and down vertically', () => {
    expect(splitPane(pane('a'), 'a', pane('b'), 'right')).toMatchObject({ kind: 'split', axis: 'horizontal', ratio: 0.5, first: { id: 'a' }, second: { id: 'b' } });
    expect(splitPane(pane('a'), 'a', pane('b'), 'left')).toMatchObject({ axis: 'horizontal', first: { id: 'b' }, second: { id: 'a' } });
    expect(splitPane(pane('a'), 'a', pane('b'), 'down')).toMatchObject({ axis: 'vertical', first: { id: 'a' }, second: { id: 'b' } });
    expect(splitPane(pane('a'), 'a', pane('b'), 'up')).toMatchObject({ axis: 'vertical', first: { id: 'b' }, second: { id: 'a' } });
    expect(panes(splitPane(pane('a'), 'a', pane('b'), 'right')).map(p => p.id)).toEqual(['a', 'b']);
  });

  it('splits deep in the tree and leaves unmatched paths untouched', () => {
    const root = split('s1', pane('a'), split('s2', pane('b'), pane('c'), 'vertical', 0.3));
    expect(splitPane(root, 'c', pane('d'), 'left')).toMatchObject({
      id: 's1', ratio: 0.5, first: { id: 'a' },
      second: { id: 's2', axis: 'vertical', ratio: 0.3, second: { axis: 'horizontal', first: { id: 'd' }, second: { id: 'c' } } },
    });
    expect(splitPane(root, 'zzz', pane('d'), 'right')).toBe(root);
  });

  it('removing a pane collapses just its parent', () => {
    const inner = split('s2', pane('b'), pane('c'), 'vertical', 0.25);
    const root = split('s1', pane('a'), inner, 'horizontal', 0.4);
    expect(removePane(root, 'c')).toMatchObject({ id: 's1', ratio: 0.4, first: { id: 'a' }, second: { id: 'b' } });
    expect(removePane(root, 'a')).toBe(inner);
    expect(removePane(pane('a'), 'a')).toBeNull();
    expect(removePane(root, 'zzz')).toBe(root);
  });

  it('clamps resized ratios so both sides stay usable', () => {
    const root = splitPane(pane('a'), 'a', pane('b'), 'right');
    const id = splitOf(root).id;
    expect(resizeSplit(root, id, -1)).toMatchObject({ kind: 'split', ratio: 0.1 });
    expect(resizeSplit(root, id, 2)).toMatchObject({ ratio: 0.9 });
    expect(resizeSplit(root, id, 0.5)).toBe(root);
    expect(resizeSplit(root, id, Number.NaN)).toBe(root);
    expect(resizeSplit(root, 'zzz', 0.7)).toBe(root);
    const lone = pane('a');
    expect(resizeSplit(lone, 'whatever', 0.5)).toBe(lone);
  });

  it('stops splitting at the pane and depth limits instead of growing an unsavable tree', () => {
    // A left spine holding exactly the pane limit.
    let full: Layout = pane('p1');
    for (let at = 2; at <= MAX_WORKSPACE_PANES; at++) full = split(`w${at}`, pane(`p${at}`), full, 'vertical');
    expect(panes(full)).toHaveLength(MAX_WORKSPACE_PANES);
    expect(splitPane(full, 'p1', pane('new'), 'right')).toBe(full);

    // A right chain as deep as the limit: panes at the bottom refuse another wrap, one level up still splits.
    let deep: Layout = pane('deep');
    for (let at = 0; at < MAX_WORKSPACE_DEPTH; at++) deep = split(`d${at}`, deep, pane(`side${at}`), 'horizontal');
    expect(splitPane(deep, 'deep', pane('new'), 'left')).toBe(deep);
    expect(splitPane(deep, 'side0', pane('new'), 'left')).toBe(deep);
    expect(splitPane(deep, 'side1', pane('new'), 'up')).not.toBe(deep);
  });

  it('refuses to save a workspace readWorkspace would reject, keeping the last good save', () => {
    const tab = createTab('s', '대화');
    const side = splitPane(tab.root, tab.focusedPaneId, pane('p2', 's'), 'right');
    const good = { tabs: [{ ...tab, root: side, focusedPaneId: 'p2' }], activeId: tab.id };
    writeWorkspace('s', good);

    const overflow = { tabs: Array.from({ length: MAX_WORKSPACE_TABS + 1 }, () => createTab('s', '대화')), activeId: 'zzz' };
    writeWorkspace('s', overflow);
    const dangling = { tabs: [{ ...tab, focusedPaneId: 'zzz' }], activeId: tab.id };
    writeWorkspace('s', dangling);
    expect(readWorkspace('s')).toEqual(good);
  });

  it('roundtrips each project’s workspace independently, ids stable and ratios kept', () => {
    const first = createTab('chat-a1', '대화');
    const side = splitPane(first.root, first.focusedPaneId, pane('p2', 'chat-a2'), 'right');
    const workspaceA = { tabs: [{ ...first, root: resizeSplit(side, splitOf(side).id, 0.25), focusedPaneId: 'p2' }], activeId: first.id };
    writeWorkspace('scope-a', workspaceA);

    const writing = createTab('chat-b1', '작업');
    const talking = createTab(null, '대화');
    const workspaceB = { tabs: [writing, talking], activeId: talking.id };
    writeWorkspace('scope-b', workspaceB);

    expect(readWorkspace('scope-a')).toEqual(workspaceA);
    expect(readWorkspace('scope-b')).toEqual(workspaceB);
  });

  it('moves the original tab and its edited split back into an explicit insertion slot', () => {
    const first = createTab('s', '대화'), middle = createTab('s', '검토'), last = createTab('s', '조사');
    const root = splitPane(middle.root, middle.focusedPaneId, pane('p2', 'other'), 'right');
    const before = { tabs: [first, { ...middle, root, focusedPaneId: 'p2' }, last], activeId: middle.id };
    const away = placeWorkspaceTab(before, middle.id, true);
    expect(away.activeId).toBe(last.id);
    expect(writeWorkspace('s', away)).toBe(true);
    const stored = readSavedWorkspace('s')!;
    expect(stored.tabs[1]).toEqual({ ...before.tabs[1], detached: true });
    const returned = placeWorkspaceTab(stored, middle.id, false, { tabId: last.id, after: true });
    expect(returned).toEqual({ tabs: [first, last, before.tabs[1]], activeId: middle.id });
  });

  it('can detach the sole tab and restore its original slot, but never inserts beside an absent or detached anchor', () => {
    const tab = createTab('s', '대화'), other = createTab('s', '검토');
    const before = { tabs: [tab], activeId: tab.id };
    const away = placeWorkspaceTab(before, tab.id, true);
    expect(writeWorkspace('s', away)).toBe(true);
    expect(placeWorkspaceTab(readWorkspace('s'), tab.id, false)).toEqual(before);
    const twoAway = placeWorkspaceTab({ ...away, tabs: [...away.tabs, other] }, other.id, true);
    expect(placeWorkspaceTab(twoAway, tab.id, false, { tabId: other.id, after: true })).toBe(twoAway);
    expect(placeWorkspaceTab(twoAway, tab.id, false, { tabId: 'missing', after: true })).toBe(twoAway);
  });

  it('keeps a collapsed tree after a roundtrip', () => {
    const tab = createTab('s', '대화');
    const grown = splitPane(splitPane(tab.root, tab.focusedPaneId, pane('p2', 's'), 'right'), tab.focusedPaneId, pane('p3', 's'), 'down');
    const collapsed = removePane(grown, tab.focusedPaneId);
    expect(collapsed).toMatchObject({ kind: 'split', first: { id: 'p3' }, second: { id: 'p2' } });
    const workspace = { tabs: [{ ...tab, root: collapsed!, focusedPaneId: 'p2' }], activeId: tab.id };
    writeWorkspace('s', workspace);
    expect(readWorkspace('s')).toEqual(workspace);
  });

  it('falls back to a new automatic tab scoped to the project when the saved workspace is corrupt', () => {
    const leaf = (id: string) => ({ kind: 'pane', id, conversationId: 'chat-1' });
    const tab = (root: unknown) => ({ id: 't1', name: '대화', root, focusedPaneId: 'p1' });
    const chain = (depth: number): unknown => depth <= 0 ? leaf('p1') : { kind: 'split', id: `d${depth}`, axis: 'horizontal', ratio: 0.5, first: leaf(`p${depth + 1}`), second: chain(depth - 1) };
    const spine = (count: number): unknown => count <= 1 ? leaf('p1') : { kind: 'split', id: `w${count}`, axis: 'vertical', ratio: 0.5, first: leaf(`p${count}`), second: spine(count - 1) };
    const valid = tab(leaf('p1'));
    const stored = (tabs: unknown[], activeId = 't1') => JSON.stringify({ version: 3, scopeId: 's', tabs, activeId });
    const damaged = [
      '{not json',
      JSON.stringify({ version: 4, scopeId: 's', tabs: [valid], activeId: 't1' }),
      JSON.stringify({ version: 3, scopeId: 'another-project', tabs: [valid], activeId: 't1' }),
      stored([]),
      stored([valid], 'zzz'),
      stored([tab({ kind: 'weird', id: 'p1' })]),
      stored([tab({ kind: 'pane', id: 'p1' })]),
      stored([tab(leaf('zzz'))]),
      stored([{ ...valid, focusedPaneId: 'zzz' }]),
      stored([valid, valid]),
      stored([tab({ kind: 'split', id: 's0', axis: 'horizontal', ratio: 0, first: leaf('p1'), second: leaf('p2') })]),
      stored([tab({ kind: 'split', id: 's0', axis: 'diagonal', ratio: 0.5, first: leaf('p1'), second: leaf('p2') })]),
      stored([tab({ kind: 'split', id: 's0', axis: 'horizontal', ratio: 0.5, first: leaf('p1'), second: leaf('p1') })]),
      stored([tab(chain(12))]),
      stored([tab(spine(24))]),
    ];
    for (const payload of damaged) {
      localStorage.setItem(key('s'), payload);
      const fallback = readWorkspace('s');
      expect(fallback.tabs, payload).toHaveLength(1);
      expect(fallback.tabs[0]!.name, payload).toBeNull();
      expect(fallback.tabs[0]!.root, payload).toMatchObject({ kind: 'pane', conversationId: null });
      expect(fallback.activeId, payload).toBe(fallback.tabs[0]!.id);
      expect(fallback.tabs[0]!.focusedPaneId, payload).toBe((fallback.tabs[0]!.root as Pane).id);
    }
  });

  it('reopens a v2 workspace with automatic defaults and keeps its explicitly named tabs', () => {
    const latest = createTab('record-1', '대화');
    const draft = createTab(null, '새 대화');
    const named = createTab('record-2', '비행 검토');
    localStorage.setItem(key('s'), JSON.stringify({
      version: 2, scopeId: 's', tabs: [latest, draft, { ...named, detached: true }], activeId: latest.id,
    }));
    expect(readWorkspace('s')).toEqual({
      tabs: [{ ...latest, name: null }, { ...draft, name: null }, { ...named, detached: true }],
      activeId: latest.id,
    });
  });

  it('discards v1 panes and detached windows rather than treating old project ids as conversation ids', () => {
    localStorage.setItem(key('s'), JSON.stringify({
      version: 1,
      tabs: [{ id: 'old-window', name: '예전 탭', detached: true, root: { kind: 'pane', id: 'old', scopeId: 'other' }, focusedPaneId: 'old' }],
      activeId: 'old-window',
    }));
    expect(readSavedWorkspace('s')).toBeNull();
    const resumed = readWorkspace('s', 'ledger-chat');
    expect(resumed.tabs[0]).toMatchObject({ root: { conversationId: 'ledger-chat' } });
    expect(resumed.tabs[0]?.id).not.toBe('old-window');
  });

  it('starts from the default tab when storage is absent', () => {
    vi.unstubAllGlobals();
    const fresh = readWorkspace('fresh');
    expect(fresh.tabs).toHaveLength(1);
    expect(fresh.tabs[0]!.name).toBeNull();
    expect(fresh.tabs[0]!.root).toMatchObject({ kind: 'pane', conversationId: null });
  });
});
