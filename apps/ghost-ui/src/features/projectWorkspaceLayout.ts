/** How a project's workspace is shaped and persists: the tab strip model and the pure split-tree algebra behind it. */

/** Where a new pane lands relative to the one it splits. */
export type Direction = 'left' | 'right' | 'up' | 'down';

/** One chat pane in the owning project. A null conversation is an empty pane, not a Host record. */
export type Pane = { kind: 'pane'; id: string; conversationId: string | null };

/** A split nests two layouts: `horizontal` puts them side by side, `vertical` stacked, and `ratio` is `first`'s share. */
export type Layout = Pane | { kind: 'split'; id: string; axis: 'horizontal' | 'vertical'; ratio: number; first: Layout; second: Layout };

/** One tab of a project. A null name follows the first pane's conversation. */
export type WorkspaceTab = { id: string; name: string | null; root: Layout; focusedPaneId: string; detached?: true };

/** A project's tab strip and its selected tab. */
export type Workspace = { tabs: WorkspaceTab[]; activeId: string };

/** A window moves the tab itself, never its pane tree. Without an explicit drop slot it returns to its old position. */
export function placeWorkspaceTab(value: Workspace, tabId: string, detached: boolean, target?: { tabId: string; after: boolean }): Workspace {
  const index = value.tabs.findIndex(tab => tab.id === tabId);
  const tab = value.tabs[index];
  if (!tab || Boolean(tab.detached) === detached) return value;
  const tabs = value.tabs.slice();
  const { detached: _detached, ...attachedTab } = tab;
  const placed = detached ? { ...attachedTab, detached: true as const } : attachedTab;
  if (target) {
    if (detached || target.tabId === tabId) return value;
    tabs.splice(index, 1);
    const anchor = tabs.findIndex(item => item.id === target.tabId && !item.detached);
    if (anchor < 0) return value;
    tabs.splice(anchor + Number(target.after), 0, placed);
  } else tabs[index] = placed;
  let activeId = value.activeId;
  if (!detached) activeId = tabId;
  else if (activeId === tabId) {
    for (let at = index + 1; at < tabs.length; at++) {
      if (!tabs[at]!.detached) return { tabs, activeId: tabs[at]!.id };
    }
    for (let at = index - 1; at >= 0; at--) {
      if (!tabs[at]!.detached) return { tabs, activeId: tabs[at]!.id };
    }
  }
  return { tabs, activeId };
}

const VERSION = 3;
/** The limits every path agrees on: decode rejects beyond them, splitPane stops at them, writeWorkspace refuses them. */
export const MAX_WORKSPACE_TABS = 12;
export const MAX_WORKSPACE_DEPTH = 6;
export const MAX_WORKSPACE_PANES = 12;
/** Both sides of a split keep at least this share when a border moves. */
export const MIN_WORKSPACE_SPLIT_SHARE = 0.1;

/** A fresh tab holding one focused pane. */
export function createTab(conversationId: string | null, name: string | null = null): WorkspaceTab {
  const root: Pane = { kind: 'pane', id: crypto.randomUUID(), conversationId };
  return { id: crypto.randomUUID(), name, root, focusedPaneId: root.id };
}

/** Every pane of a tab's tree, left to right and top to bottom. */
export function panes(root: Layout): Pane[] {
  const result: Pane[] = [];
  const visit = (node: Layout) => {
    if (node.kind === 'pane') result.push(node);
    else { visit(node.first); visit(node.second); }
  };
  visit(root);
  return result;
}

/** Splits the pane `paneId`: left/right nest a horizontal split, up/down a vertical one, the new pane on the named side. At the pane or depth limit it is a no-op. */
export function splitPane(root: Layout, paneId: string, newPane: Pane, direction: Direction): Layout {
  if (panes(root).length >= MAX_WORKSPACE_PANES) return root;
  return nestSplit(root, paneId, newPane, direction, 0);
}

/** splitPane past the breadth check, carrying how deep the target pane already sits. */
function nestSplit(root: Layout, paneId: string, newPane: Pane, direction: Direction, depth: number): Layout {
  if (root.kind === 'pane') {
    if (root.id !== paneId || depth >= MAX_WORKSPACE_DEPTH) return root;
    const axis = direction === 'left' || direction === 'right' ? 'horizontal' : 'vertical';
    return direction === 'left' || direction === 'up'
      ? { kind: 'split', id: crypto.randomUUID(), axis, ratio: 0.5, first: newPane, second: root }
      : { kind: 'split', id: crypto.randomUUID(), axis, ratio: 0.5, first: root, second: newPane };
  }
  const first = nestSplit(root.first, paneId, newPane, direction, depth + 1);
  if (first !== root.first) return { ...root, first };
  const second = nestSplit(root.second, paneId, newPane, direction, depth + 1);
  return second === root.second ? root : { ...root, second };
}

/** Removes the pane; its split parent collapses to the sibling. Returns null when the whole tree was that pane. */
export function removePane(root: Layout, paneId: string): Layout | null {
  if (root.kind === 'pane') return root.id === paneId ? null : root;
  const first = removePane(root.first, paneId);
  if (!first) return root.second;
  if (first !== root.first) return { ...root, first };
  const second = removePane(root.second, paneId);
  if (!second) return root.first;
  return second === root.second ? root : { ...root, second };
}

/** Sets `first`'s share of the split `id`, clamped so both sides stay usable. An unknown id or a non-finite ratio changes nothing. */
export function resizeSplit(root: Layout, id: string, ratio: number): Layout {
  if (root.kind === 'pane' || !Number.isFinite(ratio)) return root;
  if (root.id === id) {
    const next = Math.min(Math.max(ratio, MIN_WORKSPACE_SPLIT_SHARE), 1 - MIN_WORKSPACE_SPLIT_SHARE);
    return next === root.ratio ? root : { ...root, ratio: next };
  }
  const first = resizeSplit(root.first, id, ratio);
  if (first !== root.first) return { ...root, first };
  const second = resizeSplit(root.second, id, ratio);
  return second === root.second ? root : { ...root, second };
}

// ── Persisted per project ───────────────────────────────────────────────

export function workspaceStorageKey(scopeId: string): string { return `ghost.project.workspace:${scopeId}`; }
const isText = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 128;

/** A missing or damaged save is distinct from a new in-memory workspace when several windows are open. */
export function readSavedWorkspace(scopeId: string): Workspace | null {
  // V1 stored project IDs, not conversation IDs. Its panes must not bind to any ledger record.
  try { return decodeWorkspace(scopeId, JSON.parse(localStorage.getItem(workspaceStorageKey(scopeId)) ?? 'null')); }
  catch { return null; }
}

/** Without a saved layout, resume the latest validated conversation or show the empty state. */
export function readWorkspace(scopeId: string, latestConversationId: string | null = null): Workspace {
  const saved = readSavedWorkspace(scopeId);
  if (saved) return saved;
  const tab = createTab(latestConversationId);
  return { tabs: [tab], activeId: tab.id };
}

/** A transfer must succeed here before either window lets go of a tab. */
export function writeWorkspace(scopeId: string, workspace: Workspace): boolean {
  try {
    const saved = JSON.stringify({ version: VERSION, scopeId, tabs: workspace.tabs, activeId: workspace.activeId });
    if (!decodeWorkspace(scopeId, JSON.parse(saved))) return false;
    localStorage.setItem(workspaceStorageKey(scopeId), saved);
    return true;
  } catch { return false; }
}

/** Strict decode: one wrong edge and the whole saved workspace reads as corrupt. */
function decodeWorkspace(scopeId: string, value: unknown): Workspace | null {
  if (typeof value !== 'object' || value === null) return null;
  const saved = value as Record<string, unknown>;
  const legacy = saved.version === 2;
  if ((!legacy && saved.version !== VERSION) || saved.scopeId !== scopeId || !Array.isArray(saved.tabs) || !isText(saved.activeId)) return null;
  if (saved.tabs.length < 1 || saved.tabs.length > MAX_WORKSPACE_TABS) return null;
  const tabs: WorkspaceTab[] = [];
  const tabIds = new Set<string>();
  const nodeIds = new Set<string>();
  for (const item of saved.tabs) {
    const tab = decodeTab(item, nodeIds, legacy);
    if (!tab || tabIds.has(tab.id)) return null;
    tabIds.add(tab.id);
    tabs.push(tab);
  }
  return tabIds.has(saved.activeId) ? { tabs, activeId: saved.activeId } : null;
}

function decodeTab(value: unknown, ids: Set<string>, legacy: boolean): WorkspaceTab | null {
  if (typeof value !== 'object' || value === null) return null;
  const tab = value as Record<string, unknown>;
  if (!isText(tab.id) || !isText(tab.focusedPaneId)) return null;
  const { name } = tab;
  if (!isText(name) && (legacy || name !== null)) return null;
  if (tab.detached !== undefined && tab.detached !== true) return null;
  const paneIds = new Set<string>();
  const root = decodeLayout(tab.root, ids, paneIds, 0);
  if (!root || !paneIds.has(tab.focusedPaneId)) return null;
  const auto = legacy && (name === '대화' || name === '새 대화');
  return { id: tab.id, name: auto ? null : name, root, focusedPaneId: tab.focusedPaneId, ...(tab.detached ? { detached: true } : {}) };
}

/** Walks one saved tree, collecting node ids for uniqueness and pane ids for focus; depth and pane count stay bounded. */
function decodeLayout(value: unknown, ids: Set<string>, paneIds: Set<string>, depth: number): Layout | null {
  if (typeof value !== 'object' || value === null) return null;
  const node = value as Record<string, unknown>;
  if (!isText(node.id) || ids.has(node.id)) return null;
  if (node.kind === 'pane') {
    if ((node.conversationId !== null && !isText(node.conversationId)) || paneIds.size >= MAX_WORKSPACE_PANES) return null;
    ids.add(node.id);
    paneIds.add(node.id);
    return { kind: 'pane', id: node.id, conversationId: node.conversationId };
  }
  if (node.kind !== 'split' || depth >= MAX_WORKSPACE_DEPTH) return null;
  if (node.axis !== 'horizontal' && node.axis !== 'vertical') return null;
  if (typeof node.ratio !== 'number' || !Number.isFinite(node.ratio) || node.ratio <= 0 || node.ratio >= 1) return null;
  ids.add(node.id);
  const first = decodeLayout(node.first, ids, paneIds, depth + 1);
  const second = first ? decodeLayout(node.second, ids, paneIds, depth + 1) : null;
  return first && second ? { kind: 'split', id: node.id, axis: node.axis, ratio: node.ratio, first, second } : null;
}
