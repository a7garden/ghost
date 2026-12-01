import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronLeft, Ellipsis, History, Merge, MessageSquare, Plus, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui';
import { useCompact } from '../ui/adaptive';
import { createTab, MAX_WORKSPACE_DEPTH, MAX_WORKSPACE_PANES, MAX_WORKSPACE_TABS, MIN_WORKSPACE_SPLIT_SHARE, panes, placeWorkspaceTab, readSavedWorkspace, readWorkspace, removePane, resizeSplit, splitPane, writeWorkspace, workspaceStorageKey, type Direction, type Layout, type Pane, type Workspace, type WorkspaceTab } from './projectWorkspaceLayout';
import { allowWorkspaceWindows, closeWorkspaceWindow, openWorkspaceWindow, returnWorkspaceWindow } from './projectWorkspaceWindows';
import './project-workspace.css';

type Props = {
  scopeId: string;
  conversations: readonly Choice[];
  routeConversationId: string | null;
  requestDraft: boolean;
  active: boolean;
  tabsHost: HTMLElement | null;
  /** Set only inside a detached tab window: this shell owns exactly that tab. */
  windowTabId?: string;
  onActivate(action: () => void): void;
  onConversationChange(id: string | null): void;
  renderPane(pane: Pane, focused: boolean, bindConversation: (id: string) => void): ReactNode;
  focusedConversationRef: RefObject<string | null>;
};

type Box = { x: number; y: number; width: number; height: number };
type Size = Pick<Box, 'width' | 'height'>;
type Minimum = Size & ({ kind: 'pane' } | { kind: 'split'; first: Minimum; second: Minimum });
type Divider = { id: string; depth: number; horizontal: boolean; box: Box; span: number; ratio: number; min: number; max: number };
type Resize = { id: string; ratio: number };
type Source = { tabId: string; paneId?: string };
type Drop = { kind: 'edge'; tabId: string; paneId: string; side: Direction } | { kind: 'tab'; tabId: string }
  | { kind: 'new' } | { kind: 'order'; tabId: string; after: boolean } | { kind: 'end' };
type Placement = Extract<Drop, { kind: 'edge' | 'new' }>;

const PANE_MIN = { width: 264, height: 200 };
const DIVIDER = 1;
const COMPACT_WIDTH = 600;
const DRAG_TYPE = 'application/x-ghost-project-workspace';
const TAB_HOVER_MS = 350;
const RETURN_MIME = 'application/x-ghost-workspace-return';
/** WebKit drops custom MIME data between webviews, so a plain-text twin carries the same Ghost-prefixed transfer id. */
const RETURN_TEXT = 'ghost-workspace-return:';
const RETURN_KEY = 'ghost.project.workspace-return';
const RETURN_TTL = 30_000;
const RETURN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const directions = [
  { value: 'left', label: '왼쪽', icon: ArrowLeft },
  { value: 'right', label: '오른쪽', icon: ArrowRight },
  { value: 'up', label: '위쪽', icon: ArrowUp },
  { value: 'down', label: '아래쪽', icon: ArrowDown },
] as const;

function measure(node: Layout): Minimum {
  if (node.kind === 'pane') return { kind: 'pane', ...PANE_MIN };
  const first = measure(node.first), second = measure(node.second);
  return node.axis === 'horizontal'
    ? { kind: 'split', first, second, width: first.width + second.width + DIVIDER, height: Math.max(first.height, second.height) }
    : { kind: 'split', first, second, width: Math.max(first.width, second.width), height: first.height + second.height + DIVIDER };
}

function clamp(value: number, min: number, max: number) { return Math.max(min, Math.min(value, max)); }

function layoutBoxes(root: Layout, minimum: Minimum, size: Size, draft: Resize | null) {
  const boxes = new Map<string, Box>();
  const dividers: Divider[] = [];
  const visit = (node: Layout, fit: Minimum, box: Box, depth: number) => {
    if (node.kind === 'pane') { boxes.set(node.id, box); return; }
    if (fit.kind !== 'split') return;
    const { x, y, width, height } = box;
    const horizontal = node.axis === 'horizontal';
    const dimension = horizontal ? 'width' : 'height';
    const span = box[dimension] - DIVIDER;
    const fitMin = fit.first[dimension] / span, fitMax = 1 - fit.second[dimension] / span;
    const min = Math.min(fitMax, Math.max(fitMin, MIN_WORKSPACE_SPLIT_SHARE));
    const max = Math.max(min, Math.min(fitMax, 1 - MIN_WORKSPACE_SPLIT_SHARE));
    const ratio = clamp(draft?.id === node.id ? draft.ratio : node.ratio, min, max);
    const cut = ratio * span;
    const line = horizontal ? { x: x + cut, y, width: DIVIDER, height } : { x, y: y + cut, width, height: DIVIDER };
    dividers.push({ id: node.id, depth, box: line, horizontal, span, ratio, min, max });
    if (horizontal) {
      visit(node.first, fit.first, { x, y, width: cut, height }, depth + 1);
      visit(node.second, fit.second, { x: line.x + DIVIDER, y, width: span - cut, height }, depth + 1);
    } else {
      visit(node.first, fit.first, { x, y, width, height: cut }, depth + 1);
      visit(node.second, fit.second, { x, y: line.y + DIVIDER, width, height: span - cut }, depth + 1);
    }
  };
  visit(root, minimum, { x: 0, y: 0, ...size }, 0);
  return { boxes, dividers };
}

function position(box: Box): CSSProperties {
  return { left: box.x, top: box.y, width: box.width, height: box.height };
}

function updateTab(workspace: Workspace, id: string, update: (tab: WorkspaceTab) => WorkspaceTab): Workspace {
  const tab = workspace.tabs.find(item => item.id === id);
  if (!tab) return workspace;
  const next = update(tab);
  return next === tab ? workspace : { ...workspace, tabs: workspace.tabs.map(item => item.id === id ? next : item) };
}

function withRoot(tab: WorkspaceTab, root: Layout, focusedPaneId = tab.focusedPaneId): WorkspaceTab {
  const leaves = panes(root);
  return { ...tab, root, focusedPaneId: leaves.some(pane => pane.id === focusedPaneId) ? focusedPaneId : leaves[0]!.id };
}

function bindPane(root: Layout, paneId: string, conversationId: string | null): Layout {
  if (root.kind === 'pane') return root.id === paneId && root.conversationId !== conversationId ? { ...root, conversationId } : root;
  const first = bindPane(root.first, paneId, conversationId);
  if (first !== root.first) return { ...root, first };
  const second = bindPane(root.second, paneId, conversationId);
  return second === root.second ? root : { ...root, second };
}

function focusedPane(workspace: Workspace, windowTabId?: string): Pane | undefined {
  const tab = windowTabId === undefined
    ? workspace.tabs.find(tab => tab.id === workspace.activeId && !tab.detached) ?? workspace.tabs.find(tab => !tab.detached)
    : workspace.tabs.find(tab => tab.id === windowTabId && tab.detached);
  return tab && panes(tab.root).find(pane => pane.id === tab.focusedPaneId);
}

function openConversation(workspace: Workspace, id: string | null, name: string, windowTabId?: string): Workspace {
  const current = focusedPane(workspace, windowTabId);
  if (current?.conversationId === id) return workspace;
  const available = workspace.tabs.filter(tab => windowTabId === undefined ? !tab.detached : tab.id === windowTabId && tab.detached);
  for (const tab of available) {
    const pane = panes(tab.root).find(item => item.conversationId === id);
    if (pane) return { ...updateTab(workspace, tab.id, item => ({ ...item, focusedPaneId: pane.id })), activeId: windowTabId ?? tab.id };
  }
  if (current && (current.conversationId === null || windowTabId !== undefined || workspace.tabs.length >= MAX_WORKSPACE_TABS)) {
    const tab = available.find(item => item.focusedPaneId === current.id);
    if (tab) return updateTab(workspace, tab.id, item => ({ ...item, root: bindPane(item.root, current.id, id) }));
  }
  if (windowTabId !== undefined || workspace.tabs.length >= MAX_WORKSPACE_TABS) return workspace;
  const tab = createTab(id, name.slice(0, 128));
  return { tabs: [...workspace.tabs, tab], activeId: tab.id };
}

function closeTab(workspace: Workspace, id: string): Workspace {
  const index = workspace.tabs.findIndex(tab => tab.id === id);
  if (index < 0 || workspace.tabs.length === 1) return workspace;
  const tabs = workspace.tabs.filter(tab => tab.id !== id);
  return { tabs, activeId: workspace.activeId === id ? tabs[Math.min(index, tabs.length - 1)]!.id : workspace.activeId };
}

function reorder(workspace: Workspace, id: string, targetId?: string, after = true): Workspace {
  const tab = workspace.tabs.find(item => item.id === id);
  if (!tab || id === targetId) return workspace;
  const tabs = workspace.tabs.filter(item => item.id !== id);
  const at = targetId === undefined ? tabs.length : tabs.findIndex(item => item.id === targetId);
  if (at < 0) return workspace;
  tabs.splice(at + Number(targetId !== undefined && after), 0, tab);
  return tabs.every((item, index) => item === workspace.tabs[index]) ? workspace : { ...workspace, tabs };
}

function canSplit(root: Layout, paneId: string) {
  let count = 0, targetDepth = -1;
  function visit(node: Layout, depth: number) {
    if (node.kind === 'pane') {
      count++;
      if (node.id === paneId) targetDepth = depth;
    } else {
      visit(node.first, depth + 1);
      visit(node.second, depth + 1);
    }
  }
  visit(root, 0);
  return count < MAX_WORKSPACE_PANES && targetDepth >= 0 && targetDepth < MAX_WORKSPACE_DEPTH;
}

function canMoveToEdge(from: Required<Source>, to: WorkspaceTab, targetPaneId: string) {
  if (from.paneId === targetPaneId) return false;
  const root = from.tabId === to.id ? removePane(to.root, from.paneId) : to.root;
  return root !== null && canSplit(root, targetPaneId);
}

function canMoveToNewTab(workspace: Workspace, tabId: string) {
  return workspace.tabs.length < MAX_WORKSPACE_TABS || workspace.tabs.some(tab => tab.id === tabId && tab.root.kind === 'pane');
}

function movePane(workspace: Workspace, source: Required<Source>, target: Placement, nameFor: (pane: Pane) => string): Workspace {
  const from = workspace.tabs.find(tab => tab.id === source.tabId);
  const pane = from && panes(from.root).find(item => item.id === source.paneId);
  if (!from || !pane) return workspace;
  const remaining = removePane(from.root, pane.id);
  if (target.kind === 'edge') {
    const to = workspace.tabs.find(tab => tab.id === target.tabId);
    const base = to?.id === from.id ? remaining : to?.root;
    if (!to || !base) return workspace;
    const root = splitPane(base, target.paneId, pane, target.side);
    if (root === base) return workspace;
    const next = withRoot(to, root, pane.id);
    return {
      activeId: to.id,
      tabs: workspace.tabs.flatMap(tab => tab.id === to.id ? [next]
        : tab.id !== from.id ? [tab] : remaining ? [withRoot(tab, remaining)] : []),
    };
  }
  if (remaining && workspace.tabs.length >= MAX_WORKSPACE_TABS) return workspace;
  const tab: WorkspaceTab = { id: crypto.randomUUID(), name: nameFor(pane).slice(0, 128), root: pane, focusedPaneId: pane.id };
  const tabs = workspace.tabs.flatMap(item => item.id !== from.id ? [item] : remaining ? [withRoot(item, remaining)] : []);
  return { tabs: [...tabs, tab], activeId: tab.id };
}

function edgeOf(event: DragEvent<HTMLElement>): Direction | undefined {
  const box = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
  const nearest = Math.min(x, 1 - x, y, 1 - y);
  if (nearest > 0.26) return undefined;
  if (nearest === x) return 'left';
  if (nearest === 1 - x) return 'right';
  return nearest === y ? 'up' : 'down';
}

function sameDrop(a: Drop | null, b: Drop | null) {
  if (a?.kind !== b?.kind) return false;
  if (!a || !b) return true;
  if (a.kind === 'end' || a.kind === 'new') return true;
  if (!('tabId' in b) || a.tabId !== b.tabId) return false;
  if (a.kind === 'order') return b.kind === 'order' && a.after === b.after;
  if (a.kind === 'edge') return b.kind === 'edge' && a.paneId === b.paneId && a.side === b.side;
  return true;
}
function readStored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

export function ProjectWorkspace(props: Props) {
  return <ScopeWorkspace key={props.scopeId} {...props}/>;
}

function ScopeWorkspace({ scopeId, conversations, routeConversationId, requestDraft, active, tabsHost, onActivate, onConversationChange, focusedConversationRef, renderPane, windowTabId }: Props) {
  const names = useMemo(() => new Map(conversations.map(conversation => [conversation.id, conversation.label])), [conversations]);
  const nameFor = (pane: Pane) => pane.conversationId === null ? '새 대화' : names.get(pane.conversationId) ?? '열 수 없는 대화';
  const [workspace, setWorkspace] = useState(() => readWorkspace(scopeId, requestDraft ? null : routeConversationId ?? conversations[0]?.id));
  const current = useRef(workspace);
  const savedRaw = useRef<string | null | undefined>(undefined);
  if (savedRaw.current === undefined) savedRaw.current = readStored(workspaceStorageKey(scopeId));
  const returnId = useRef<string | null>(null);
  const detachHost = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const source = useRef<Source | null>(null);
  const tabHover = useRef<{ tabId: string; timer: number } | null>(null);
  const [drop, showDrop] = useState<Drop | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [resizeDraft, setResizeDraft] = useState<Resize | null>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const compactScreen = useCompact();
  const windowMode = windowTabId !== undefined;
  const windows = useMemo(allowWorkspaceWindows, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingDetach, setPendingDetach] = useState<string | null>(null);
  const [detachError, setDetachError] = useState('');
  const [detachDrag, setDetachDrag] = useState(false);
  const [detachOver, setDetachOver] = useState(false);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!active || !element) return;
    const sizeOf = (width: number, height: number) => setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    sizeOf(element.clientWidth, element.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) sizeOf(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  useLayoutEffect(() => () => { if (tabHover.current) window.clearTimeout(tabHover.current.timer); }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === workspaceStorageKey(scopeId)) syncFromStorage(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scopeId]);
  useLayoutEffect(() => { if (pendingDetach !== null) detachHost.current?.focus(); }, [pendingDetach]);
  useEffect(() => {
    const clear = () => clearReturnDrag();
    window.addEventListener('pagehide', clear);
    return () => { window.removeEventListener('pagehide', clear); clear(); };
  }, []);

  const ownTab = windowMode ? workspace.tabs.find(tab => tab.id === windowTabId && tab.detached) : undefined;
  const attached = useMemo(() => windowMode ? [] : workspace.tabs.filter(tab => !tab.detached), [windowMode, workspace.tabs]);
  const stripTabs = useMemo(() => windowMode ? ownTab ? [ownTab] : [] : attached, [windowMode, ownTab, attached]);
  const detachedTabs = useMemo(() => windowMode ? [] : workspace.tabs.filter(tab => tab.detached), [windowMode, workspace.tabs]);
  // The strip never speaks for the whole record: a detached shell shows only its own tab, the main window only attached ones.
  const selected = windowMode ? ownTab : attached.find(tab => tab.id === workspace.activeId) ?? attached[0];
  useLayoutEffect(() => {
    focusedConversationRef.current = selected ? focusedPane(workspace, windowTabId)?.conversationId ?? null : null;
  }, [focusedConversationRef, selected, windowTabId, workspace]);
  const shown = stripTabs.find(tab => tab.id === preview) ?? selected;
  const previewing = shown !== undefined && shown !== selected;
  const minimum = useMemo(() => shown ? measure(shown.root) : null, [shown?.root]);
  const compact = compactScreen || !shown || size.width < Math.max(COMPACT_WIDTH, minimum?.width ?? 0) || size.height < (minimum?.height ?? 0);
  const geometry = useMemo(() => shown && minimum && active && !compact ? layoutBoxes(shown.root, minimum, size, resizeDraft) : null, [active, compact, shown, minimum, size, resizeDraft]);
  const tabPanes = useMemo(() => stripTabs.map(tab => ({ tab, leaves: panes(tab.root) })), [stripTabs]);
  const paneName = (pane: Pane, leaves: Pane[]) => leaves.length === 1 ? nameFor(pane) : `${nameFor(pane)} · 패널 ${leaves.indexOf(pane) + 1}`;

  /** Several windows can hold this project; adopt the newest record before any read-modify-write. */
  function syncFromStorage(): Workspace {
    const raw = readStored(workspaceStorageKey(scopeId));
    if (raw === null || raw === savedRaw.current) return current.current;
    const saved = readSavedWorkspace(scopeId);
    if (!saved) return current.current;
    savedRaw.current = raw;
    current.current = saved;
    setWorkspace(saved);
    return saved;
  }

  function persist(next: Workspace) {
    if (next === current.current) return;
    current.current = next;
    setWorkspace(next);
    if (writeWorkspace(scopeId, next)) { savedRaw.current = readStored(workspaceStorageKey(scopeId)); setNotice(null); }
    else setNotice('저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }

  const selectAddress = useEffectEvent((id: string | null) => {
    const value = syncFromStorage();
    const next = openConversation(value, id, id === null ? '새 대화' : names.get(id)!, windowTabId);
    persist(next);
    if (focusedPane(next, windowTabId)?.conversationId !== id) setNotice('다른 창의 탭을 합친 뒤 대화를 열어 주세요.');
  });
  useLayoutEffect(() => {
    if (!active) return;
    if (requestDraft) selectAddress(null);
    else if (routeConversationId !== null) selectAddress(routeConversationId);
  }, [active, requestDraft, routeConversationId]);

  function change(update: (value: Workspace) => Workspace, focus?: (next: Workspace) => void) {
    const action = () => {
      const previous = syncFromStorage();
      const next = update(previous);
      persist(next);
      const before = focusedPane(previous), after = focusedPane(next, windowTabId);
      if (!windowMode && (!active || before?.id !== after?.id || before?.conversationId !== after?.conversationId)) {
        onConversationChange(after?.conversationId ?? null);
      }
      if (focus) requestAnimationFrame(() => focus(next));
    };
    if (active) action();
    else onActivate(action);
  }

  function addTab() {
    change(value => {
      if (value.tabs.length >= MAX_WORKSPACE_TABS) return value;
      const tab = createTab(null, '새 대화');
      return { tabs: [...value.tabs, tab], activeId: tab.id };
    }, next => focusTab(next.activeId));
  }

  /** The detached mark is written before any window is asked for, so the shell that opens always finds its tab. */
  function detachTab(tabId: string): boolean {
    const value = syncFromStorage();
    if (!value.tabs.some(tab => tab.id === tabId)) return false;
    const marked = placeWorkspaceTab(value, tabId, true);
    if (marked === value) return true;
    if (!writeWorkspace(scopeId, marked)) { setNotice('탭 상태를 저장할 수 없어 새 창을 열지 않았어요.'); return false; }
    savedRaw.current = readStored(workspaceStorageKey(scopeId));
    current.current = marked;
    setWorkspace(marked);
    if ((focusedPane(value)?.conversationId ?? null) !== (focusedPane(marked)?.conversationId ?? null)) {
      onConversationChange(focusedPane(marked)?.conversationId ?? null);
    }
    requestAnimationFrame(() => focusTab(marked.activeId));
    return true;
  }

  function openDetached(tabId: string) {
    setDetachError('');
    if (!detachTab(tabId)) { setPendingDetach(null); return; }
    setPendingDetach(null);
    // Called while the click or drop still holds activation; only a window that never appeared rejects.
    void openWorkspaceWindow(scopeId, tabId).then(() => setPendingDetach(null), reason => {
      const value = syncFromStorage();
      if (value.tabs.some(tab => tab.id === tabId && tab.detached)) {
        const back = placeWorkspaceTab(value, tabId, false);
        if (back !== value && writeWorkspace(scopeId, back)) {
          savedRaw.current = readStored(workspaceStorageKey(scopeId));
          current.current = back;
          setWorkspace(back);
          onConversationChange(focusedPane(back)?.conversationId ?? null);
        }
      }
      setDetachError(reason instanceof Error ? reason.message : String(reason));
      setPendingDetach(tabId);
    });
  }

  function focusTab(tabId: string) {
    strip.current?.querySelector<HTMLButtonElement>(`[data-workspace-tab="${CSS.escape(tabId)}"]`)?.focus();
  }

  function focusPane(paneId: string) {
    canvas.current?.querySelector<HTMLButtonElement>(`[data-workspace-handle="${CSS.escape(paneId)}"]`)?.focus({ preventScroll: true });
  }

  function selectPane(tabId: string, paneId: string, moveFocus = false) {
    change(value => updateTab(value, tabId, tab => tab.focusedPaneId === paneId ? tab : { ...tab, focusedPaneId: paneId }),
      moveFocus ? () => focusPane(paneId) : undefined);
  }

  function move(source: Required<Source>, target: Placement, restoreFocus = false) {
    change(value => movePane(value, source, target, nameFor), restoreFocus ? () => focusPane(source.paneId) : undefined);
  }

  function startDrag(event: DragEvent<HTMLElement>, from: Source) {
    source.current = from;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_TYPE, '1');
  }
  /** A detached tab drags itself home: the payload carries only a transfer id, never the tab or its tree. */
  function startTabDrag(event: DragEvent<HTMLElement>, tabId: string) {
    if (!windowMode) {
      startDrag(event, { tabId });
      if (windows) setDetachDrag(true);
      return;
    }
    const id = crypto.randomUUID();
    returnId.current = id;
    try {
      localStorage.setItem(`${RETURN_KEY}:${id}`, JSON.stringify({ scopeId, tabId, at: Date.now() }));
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(RETURN_MIME, `${RETURN_TEXT}${id}`);
      event.dataTransfer.setData('text/plain', `${RETURN_TEXT}${id}`);
    } catch { returnId.current = null; }
  }

  function clearReturnDrag() {
    const id = returnId.current;
    returnId.current = null;
    if (id) { try { localStorage.removeItem(`${RETURN_KEY}:${id}`); } catch { /* nothing left to clear */ } }
  }

  function endTabDrag() {
    if (windowMode) clearReturnDrag();
    else endDrag();
  }

  function cancelTabHover(tabId?: string) {
    const pending = tabHover.current;
    if (!pending || (tabId !== undefined && tabId !== pending.tabId)) return;
    window.clearTimeout(pending.timer);
    tabHover.current = null;
  }

  function endDrag() {
    source.current = null;
    cancelTabHover();
    showDrop(null);
    setPreview(null);
    setDetachDrag(false);
    setDetachOver(false);
  }

  function dragged(event: DragEvent<HTMLElement>) {
    return event.dataTransfer.types.includes(DRAG_TYPE) ? source.current : null;
  }
  /** Only the owning project's primary window takes a returning tab, and only while one is really away. */
  function incomingReturn(event: DragEvent<HTMLElement>): boolean {
    if (windowMode || !windows) return false;
    const types = event.dataTransfer.types;
    if (types.includes(DRAG_TYPE)) return false;
    if (!types.includes(RETURN_MIME) && !types.includes('text/plain')) return false;
    syncFromStorage();
    return current.current.tabs.some(tab => tab.detached);
  }

  function takeReturnTab(event: DragEvent<HTMLElement>): string | null {
    if (windowMode || !windows) return null;
    const payload = event.dataTransfer.getData(RETURN_MIME) || event.dataTransfer.getData('text/plain');
    const id = payload.startsWith(RETURN_TEXT) ? payload.slice(RETURN_TEXT.length) : '';
    if (!RETURN_ID.test(id)) return null;
    let entry: { scopeId: string; tabId: string; at: number } | null = null;
    try { entry = JSON.parse(localStorage.getItem(`${RETURN_KEY}:${id}`) ?? 'null'); } catch { entry = null; }
    try { localStorage.removeItem(`${RETURN_KEY}:${id}`); } catch { /* best effort */ }
    if (!entry || entry.scopeId !== scopeId || Date.now() - entry.at > RETURN_TTL) return null;
    const value = syncFromStorage();
    return value.tabs.some(tab => tab.id === entry.tabId && tab.detached) ? entry.tabId : null;
  }

  function hover(event: DragEvent<HTMLElement>, target: Drop) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    showDrop(previous => sameDrop(previous, target) ? previous : target);
  }

  function leave(event: DragEvent<HTMLElement>, kind: Drop['kind'], tabId?: string) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (tabId !== undefined) cancelTabHover(tabId);
    showDrop(previous => previous?.kind === kind ? null : previous);
  }

  function overTab(event: DragEvent<HTMLElement>, tab: WorkspaceTab) {
    const from = dragged(event);
    if (!from) {
      if (incomingReturn(event)) {
        const box = event.currentTarget.getBoundingClientRect();
        hover(event, { kind: 'order', tabId: tab.id, after: event.clientX >= box.left + box.width / 2 });
      }
      return;
    }
    if (from.paneId) {
      if (tabHover.current?.tabId !== tab.id && preview !== tab.id) {
        cancelTabHover();
        tabHover.current = { tabId: tab.id, timer: window.setTimeout(() => {
          tabHover.current = null;
          setPreview(tab.id);
        }, TAB_HOVER_MS) };
      }
      if (from.tabId !== tab.id && canSplit(tab.root, tab.focusedPaneId)) hover(event, { kind: 'tab', tabId: tab.id });
      else showDrop(null);
    } else if (from.tabId !== tab.id) {
      const box = event.currentTarget.getBoundingClientRect();
      hover(event, { kind: 'order', tabId: tab.id, after: event.clientX >= box.left + box.width / 2 });
    }
  }

  function dropOnTab(event: DragEvent<HTMLElement>, tab: WorkspaceTab) {
    const from = dragged(event);
    if (!from) {
      const tabId = takeReturnTab(event);
      if (!tabId) return;
      event.preventDefault();
      endDrag();
      const box = event.currentTarget.getBoundingClientRect();
      change(value => placeWorkspaceTab(value, tabId, false, { tabId: tab.id, after: event.clientX >= box.left + box.width / 2 }),
        next => focusTab(next.activeId));
      return;
    }
    if (from.tabId === tab.id) return;
    event.preventDefault();
    endDrag();
    if (from.paneId) move({ ...from, paneId: from.paneId }, { kind: 'edge', tabId: tab.id, paneId: tab.focusedPaneId, side: 'right' });
    else {
      const box = event.currentTarget.getBoundingClientRect();
      change(value => reorder(value, from.tabId, tab.id, event.clientX >= box.left + box.width / 2));
    }
  }

  const tabs = <div className="project-workspace-tabs" role="group" aria-label="대화 탭" ref={strip}>
    <div className="project-workspace-tabs__scroll">
    {stripTabs.map((tab, index) => {
      const adjacent = (offset: number) => stripTabs[index + offset];
      const name = tab.name === '새 대화' && tab.root.kind === 'pane' ? (names.get(tab.root.conversationId ?? '') ?? tab.name) : tab.name;
      const step = (offset: number) => {
        const target = adjacent(offset);
        if (target) change(value => reorder(value, tab.id, target.id, offset > 0), () => focusTab(tab.id));
      };
      return <div className="project-workspace-tab" key={tab.id}
        data-preview={(preview === tab.id && previewing) || (drop?.kind === 'tab' && drop.tabId === tab.id) || undefined}
        data-drop={drop?.kind === 'order' && drop.tabId === tab.id ? drop.after ? 'after' : 'before' : undefined}
        onDragOver={event => overTab(event, tab)}
        onDragLeave={event => leave(event, source.current?.paneId ? 'tab' : 'order', tab.id)}
        onDrop={event => dropOnTab(event, tab)}>
        <button type="button" className="project-tab project-workspace-tab__name" data-workspace-tab={tab.id} title={name}
          aria-current={active && tab.id === selected?.id ? 'page' : undefined} draggable
          onClick={() => { if (!windowMode) change(value => value.activeId === tab.id ? value : { ...value, activeId: tab.id }); }}
          onDragStart={event => startTabDrag(event, tab.id)} onDragEnd={endTabDrag}>{name}</button>
        <TabActions name={name} canLeft={Boolean(adjacent(-1))} canRight={Boolean(adjacent(1))} canClose={workspace.tabs.length > 1}
          canDetach={windows && !windowMode} canMerge={windowMode}
          onDetach={() => openDetached(tab.id)}
          onMerge={() => void returnWorkspaceWindow(scopeId, tab.id).catch(reason => setNotice(reason instanceof Error ? reason.message : String(reason)))}
          onStep={step} onRename={name => change(value => updateTab(value, tab.id, item => item.name === name ? item : { ...item, name }), () => focusTab(tab.id))}
          onClose={() => change(value => closeTab(value, tab.id), next => focusTab(next.activeId))}/>
      </div>;
    })}
    {!windowMode && <div className="project-workspace-tabs__tail" data-workspace-tabs-tail data-drop={drop?.kind === 'new' || drop?.kind === 'end' || undefined}
      onDragOver={event => {
        const from = dragged(event);
        if (from) {
          cancelTabHover();
          setPreview(null);
          if (!from.paneId || canMoveToNewTab(workspace, from.tabId)) hover(event, { kind: from.paneId ? 'new' : 'end' });
        } else if (incomingReturn(event)) hover(event, { kind: 'end' });
      }} onDragLeave={event => leave(event, source.current?.paneId ? 'new' : 'end')}
      onDrop={event => {
        const from = dragged(event);
        if (from) {
          event.preventDefault();
          endDrag();
          if (from.paneId) move({ ...from, paneId: from.paneId }, { kind: 'new' });
          else change(value => reorder(value, from.tabId));
          return;
        }
        const tabId = takeReturnTab(event);
        if (!tabId) return;
        event.preventDefault();
        endDrag();
        const last = stripTabs[stripTabs.length - 1];
        change(value => placeWorkspaceTab(value, tabId, false, last && last.id !== tabId ? { tabId: last.id, after: true } : undefined),
          next => focusTab(next.activeId));
      }}/>}
    {!windowMode && windows && <button type="button" ref={detachHost} className="project-workspace-detach" data-workspace-detach-drop
      data-over={detachOver || undefined} data-blocked={pendingDetach !== null || undefined} title={pendingDetach !== null ? detachError : undefined}
      hidden={!detachDrag && pendingDetach === null}
      onClick={() => { if (pendingDetach !== null) openDetached(pendingDetach); }}
      onDragOver={event => {
        const from = dragged(event);
        if (!from || from.paneId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDetachOver(true);
      }}
      onDragLeave={event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDetachOver(false);
      }}
      onDrop={event => {
        const from = dragged(event);
        if (!from || from.paneId) return;
        event.preventDefault();
        setDetachOver(false);
        endDrag();
        openDetached(from.tabId);
      }}>
      {pendingDetach !== null ? '새 창을 열지 못했어요 · 클릭해서 다시 열기' : '여기에 놓아 새 창으로 분리'}
    </button>}
    {!windowMode && detachedTabs.length > 0 && <DetachedTabs tabs={detachedTabs} canReopen={windows} onReopen={openDetached}
      onMerge={tabId => change(value => placeWorkspaceTab(value, tabId, false), next => focusTab(next.activeId))}/>}
    {notice && <p className="project-workspace-notice" role="status" data-workspace-notice>{notice}</p>}
    </div>
    {!windowMode && <div className="project-workspace-tabs__toolbar">
      <button type="button" className="project-workspace-tabs__add" aria-label="새 탭" title={workspace.tabs.length >= MAX_WORKSPACE_TABS ? `탭은 ${MAX_WORKSPACE_TABS}개까지 열 수 있습니다.` : '새 탭'}
        disabled={workspace.tabs.length >= MAX_WORKSPACE_TABS} onClick={addTab}><Plus size={17} aria-hidden="true"/></button>
      {conversations.length > 0 && <ConversationHistory conversations={conversations}
        onOpen={id => change(value => openConversation(value, id, names.get(id)!), next => focusTab(next.activeId))}/>}
    </div>}
  </div>;

  // Split borders belong to the tab on screen; holding its id keeps a late resize write off the neighbours.
  function dividerEls() {
    if (!geometry || previewing) return null;
    const tabId = shown?.id;
    if (!tabId) return null;
    return geometry.dividers.map(divider => <SplitDivider key={divider.id} divider={divider}
      onPreview={setResizeDraft} onResize={ratio => change(value => updateTab(value, tabId, tab => {
        const root = resizeSplit(tab.root, divider.id, ratio);
        return root === tab.root ? tab : { ...tab, root };
      }))}/>);
  }
  return <>
    {tabsHost && createPortal(tabs, tabsHost)}
    <div className="project-workspace" ref={canvas} hidden={!active} data-compact={compact || undefined}
      data-multiple={!compact && shown?.root.kind === 'split' || undefined} aria-label="프로젝트 대화">
      {/* One keyed sibling list keeps chat state when its pane changes split, position, or tab. */}
      {tabPanes.flatMap(({ tab, leaves }) => leaves.map(pane => {
        const visible = shown !== undefined && active && tab.id === shown.id && (!compact || pane.id === shown.focusedPaneId);
        const interactive = visible && !previewing;
        const focused = interactive && selected !== undefined && pane.id === selected.focusedPaneId;
        const box = visible ? geometry?.boxes.get(pane.id) : undefined;
        const edge = drop?.kind === 'edge' && drop.paneId === pane.id ? drop.side
          : drop?.kind === 'tab' && drop.tabId === tab.id && pane.id === tab.focusedPaneId ? 'right' : undefined;
        const from = { tabId: tab.id, paneId: pane.id };
        const name = paneName(pane, leaves);
        const controls = <PaneActions pane={pane} name={name} enabled={interactive}
          conversations={conversations} otherTabs={interactive && !windowMode ? attached.filter(item => item.id !== tab.id) : []}
          otherPanes={interactive ? leaves.filter(item => item.id !== pane.id).map(item => ({ id: item.id, label: paneName(item, leaves) })) : []}
          canSplitPane={interactive && canSplit(tab.root, pane.id)} canNewTab={!windowMode && canMoveToNewTab(workspace, tab.id)}
          canMoveToPane={id => canMoveToEdge(from, tab, id)}
          compact={compact} canClose={leaves.length > 1 || workspace.tabs.length > 1}
          onDragStart={event => startDrag(event, from)} onDragEnd={endDrag}
          onSelect={id => selectPane(tab.id, id, true)}
          onSplit={(conversationId, side) => change(value => updateTab(value, tab.id, item => {
            const added: Pane = { kind: 'pane', id: crypto.randomUUID(), conversationId };
            const root = splitPane(item.root, pane.id, added, side);
            return root === item.root ? item : withRoot(item, root, added.id);
          }), next => focusPane(next.tabs.find(item => item.id === tab.id)?.focusedPaneId ?? pane.id))}
          onConversation={id => change(value => updateTab(value, tab.id, item => {
            const root = bindPane(item.root, pane.id, id);
            return root === item.root ? item : withRoot(item, root, pane.id);
          }), () => focusPane(pane.id))}
          onClose={() => change(value => {
            const item = value.tabs.find(candidate => candidate.id === tab.id);
            if (!item) return value;
            const root = removePane(item.root, pane.id);
            return root ? updateTab(value, tab.id, entry => withRoot(entry, root)) : closeTab(value, tab.id);
          }, next => { const tab = next.tabs.find(item => item.id === next.activeId); if (tab) focusPane(tab.focusedPaneId); })}
          onMoveTab={target => move(from, target ? { kind: 'edge', tabId: target.id, paneId: target.focusedPaneId, side: 'right' } : { kind: 'new' }, true)}
          onMovePane={(id, side) => move(from, { kind: 'edge', tabId: tab.id, paneId: id, side }, true)}/>;
        return <PaneView key={pane.id} pane={pane} visible={visible} focused={focused} name={name}
          box={box} edge={edge} controls={controls} renderPane={renderPane}
          bindConversation={id => {
            // Creation can finish after the pane moves. Don't retarget a replaced pane or leave another view.
            const value = syncFromStorage();
            const owner = value.tabs.find(item => panes(item.root).some(leaf => leaf.id === pane.id && leaf.conversationId === pane.conversationId));
            if (!owner) return;
            const root = bindPane(owner.root, pane.id, id);
            if (root === owner.root) return;
            persist(updateTab(value, owner.id, item => ({ ...item, root })));
            if (active && !windowMode && focusedPane(value)?.id === pane.id) onConversationChange(id);
          }}
          onSelect={() => { if (interactive && !focused) selectPane(tab.id, pane.id); }}
          onDragOver={event => {
            const origin = dragged(event);
            const side = origin?.paneId && origin.paneId !== pane.id ? edgeOf(event) : undefined;
            if (side && origin?.paneId && canMoveToEdge({ tabId: origin.tabId, paneId: origin.paneId }, tab, pane.id)) {
              hover(event, { kind: 'edge', tabId: tab.id, paneId: pane.id, side });
            } else showDrop(previous => previous?.kind === 'edge' ? null : previous);
          }} onDragLeave={event => leave(event, 'edge')}
          onDrop={event => {
            const origin = dragged(event);
            const side = origin?.paneId && origin.paneId !== pane.id ? edgeOf(event) : undefined;
            if (!origin?.paneId || !side) return;
            event.preventDefault();
            endDrag();
            move({ ...origin, paneId: origin.paneId }, { kind: 'edge', tabId: tab.id, paneId: pane.id, side });
          }}/>;
      }))}
      {windowMode && !ownTab && <div className="project-workspace__away" role="status">
        <p>이 창에서 탭을 열 수 없습니다.</p>
        <button type="button" className="project-workspace__away-close" data-workspace-window-close
          onClick={() => { void closeWorkspaceWindow().catch(reason => setNotice(reason instanceof Error ? reason.message : String(reason))); }}>이 창 닫기</button>
      </div>}
      {!windowMode && !shown && <div className="project-workspace__away" role="status">
        <p>모든 탭이 다른 창에 있어요</p>
      </div>}
      {dividerEls()}
    </div>
  </>;
}

function PaneView({ pane, name, visible, focused, box, edge, controls, renderPane, bindConversation, onSelect, onDragOver, onDragLeave, onDrop }: {
  pane: Pane; name: string; visible: boolean; focused: boolean; box?: Box; edge?: Direction; controls: ReactNode;
  renderPane: Props['renderPane']; bindConversation(id: string): void; onSelect(): void;
  onDragOver(event: DragEvent<HTMLElement>): void; onDragLeave(event: DragEvent<HTMLElement>): void; onDrop(event: DragEvent<HTMLElement>): void;
}) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  return <section className="project-workspace__pane" aria-label={name} hidden={!visible} style={box ? position(box) : undefined}
    data-focused={focused || undefined} data-drop={edge}
    onFocusCapture={event => { if (event.currentTarget.contains(event.target)) onSelect(); }}
    onPointerDownCapture={event => { if (event.target instanceof Node && event.currentTarget.contains(event.target)) onSelect(); }}
    onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
    {controls}
    {(opened || visible) && renderPane(pane, focused, bindConversation)}
  </section>;
}

function SplitDivider({ divider, onPreview, onResize }: { divider: Divider; onPreview(draft: Resize | null): void; onResize(ratio: number): void }) {
  const gesture = useRef<{ pointer: number; start: number; ratio: number; last: number } | null>(null);
  useLayoutEffect(() => () => { if (gesture.current) onPreview(null); }, [onPreview]);
  const { id, depth, horizontal, box, min, max, ratio, span } = divider;
  // At a T-junction the full-length border owns the overlapping hit area.
  return <div className="project-workspace__divider" style={{ ...position(box), zIndex: MAX_WORKSPACE_DEPTH - depth }} role="separator" tabIndex={0}
    aria-orientation={horizontal ? 'vertical' : 'horizontal'} aria-label={horizontal ? '패널 너비' : '패널 높이'}
    aria-valuemin={Math.round(min * 100)} aria-valuemax={Math.round(max * 100)} aria-valuenow={Math.round(ratio * 100)}
    onPointerDown={event => {
      if (event.button !== 0 || gesture.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.current = { pointer: event.pointerId, start: horizontal ? event.clientX : event.clientY, ratio, last: ratio };
    }} onPointerMove={event => {
      const drag = gesture.current;
      if (!drag || drag.pointer !== event.pointerId) return;
      const cursor = horizontal ? event.clientX : event.clientY;
      const next = clamp(drag.ratio + (cursor - drag.start) / span, min, max);
      if (next !== drag.last) { drag.last = next; onPreview({ id, ratio: next }); }
    }} onPointerUp={event => {
      const drag = gesture.current;
      if (!drag || drag.pointer !== event.pointerId) return;
      gesture.current = null;
      onPreview(null);
      if (drag.last !== drag.ratio) onResize(drag.last);
    }} onLostPointerCapture={event => {
      if (gesture.current?.pointer === event.pointerId) { gesture.current = null; onPreview(null); }
    }} onDoubleClick={() => onResize(0.5)} onKeyDown={event => {
      const step = event.shiftKey ? 0.1 : 0.025;
      let next: number;
      switch (event.key) {
        case horizontal ? 'ArrowLeft' : 'ArrowUp': next = ratio - step; break;
        case horizontal ? 'ArrowRight' : 'ArrowDown': next = ratio + step; break;
        case 'Home': next = min; break;
        case 'End': next = max; break;
        case 'Enter': next = 0.5; break;
        default: return;
      }
      event.preventDefault();
      onResize(event.key === 'Enter' ? next : clamp(next, min, max));
    }}/>;
}

function NameForm({ initial = '', submit, onSubmit }: { initial?: string; submit: string; onSubmit(name: string): void }) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name) onSubmit(name);
  }
  return <form className="project-workspace-name-form" onSubmit={save}>
    <label>탭 이름<input name="name" required maxLength={128} defaultValue={initial} autoComplete="off"/></label>
    <button type="submit">{submit}</button>
  </form>;
}

function ConversationHistory({ conversations, onOpen }: { conversations: readonly Choice[]; onOpen(id: string): void }) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button type="button" className="project-workspace-tabs__add" aria-label="기존 대화 열기" title="기존 대화 열기"><History size={16} aria-hidden="true"/></button></PopoverTrigger>
    <PopoverContent align="start" className="project-workspace-menu" aria-label="기존 대화 열기">
      <div className="project-workspace-menu__list project-workspace-menu__history">
        <p>기존 대화</p>
        {conversations.map(item => <button type="button" key={item.id} onClick={() => { setOpen(false); onOpen(item.id); }}>{item.label}</button>)}
      </div>
    </PopoverContent>
  </Popover>;
}
function DetachedTabs({ tabs, canReopen, onReopen, onMerge }: {
  tabs: WorkspaceTab[]; canReopen: boolean; onReopen(tabId: string): void; onMerge(tabId: string): void;
}) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button type="button" className="project-workspace-tabs__detached" data-workspace-detached
      aria-label={`분리된 탭 ${tabs.length}개`} title="분리된 탭"><AppWindow size={15} aria-hidden="true"/><span aria-hidden="true">{tabs.length}</span></button></PopoverTrigger>
    <PopoverContent align="end" className="project-workspace-menu" aria-label="분리된 탭">
      <div className="project-workspace-menu__list">
        <p>다른 창에 있는 탭</p>
        {tabs.map(tab => <div className="project-workspace-detached-row" key={tab.id}>
          <button type="button" data-workspace-detached-tab={tab.id} disabled={!canReopen} title={canReopen ? '창 다시 열기' : undefined}
            onClick={() => { setOpen(false); onReopen(tab.id); }}><span>{tab.name}</span></button>
          <button type="button" data-workspace-detached-merge={tab.id} aria-label={`${tab.name} 원래 창으로 합치기`} title="원래 창으로 합치기"
            onClick={() => { setOpen(false); onMerge(tab.id); }}><Merge size={14} aria-hidden="true"/></button>
        </div>)}
      </div>
    </PopoverContent>
  </Popover>;
}

function TabActions({ name, canLeft, canRight, canClose, canDetach, canMerge, onStep, onRename, onClose, onDetach, onMerge }: {
  name: string; canLeft: boolean; canRight: boolean; canClose: boolean; canDetach: boolean; canMerge: boolean;
  onStep(offset: number): void; onRename(name: string): void; onClose(): void; onDetach(): void; onMerge(): void;
}) {
  const [mode, setMode] = useState<'actions' | 'rename' | null>(null);
  const contents = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (mode !== 'rename') return;
    const input = contents.current?.querySelector('input');
    input?.focus();
    input?.select();
  }, [mode]);
  return <Popover open={mode !== null} onOpenChange={open => setMode(open ? 'actions' : null)}>
    <PopoverTrigger asChild><button type="button" className="project-workspace-tab__actions" aria-label={`${name} 탭 메뉴`} title="탭 메뉴"><Ellipsis size={14} aria-hidden="true"/></button></PopoverTrigger>
    <PopoverContent align="start" className="project-workspace-menu" aria-label={`${name} 탭 메뉴`}>
      <div ref={contents} className="project-workspace-menu__list">
        {mode === 'rename'
          ? <NameForm initial={name} submit="이름 바꾸기" onSubmit={next => { setMode(null); onRename(next); }}/>
          : <>
            <button type="button" onClick={() => setMode('rename')}>이름 바꾸기</button>
            {canDetach && <button type="button" data-workspace-detach onClick={() => { setMode(null); onDetach(); }}><AppWindow size={15} aria-hidden="true"/>새 창으로 분리</button>}
            {canMerge && <button type="button" data-workspace-merge onClick={() => { setMode(null); onMerge(); }}><Merge size={15} aria-hidden="true"/>원래 창으로 합치기</button>}
            <button type="button" disabled={!canLeft} onClick={() => { setMode(null); onStep(-1); }}><ArrowLeft size={15} aria-hidden="true"/>왼쪽으로 이동</button>
            <button type="button" disabled={!canRight} onClick={() => { setMode(null); onStep(1); }}><ArrowRight size={15} aria-hidden="true"/>오른쪽으로 이동</button>
            <button type="button" disabled={!canClose} onClick={() => { setMode(null); onClose(); }}><X size={15} aria-hidden="true"/>탭 닫기</button>
          </>}
      </div>
    </PopoverContent>
  </Popover>;
}

type Choice = { id: string; label: string };
type PaneMenu = { kind: 'actions' | 'conversation' | 'tabs' | 'panes' | 'targets' }
  | { kind: 'split'; side: Direction } | { kind: 'position'; target: Choice };

function PaneActions({ pane, name, enabled, conversations, otherTabs, otherPanes, compact, canClose, canSplitPane, canNewTab, canMoveToPane,
  onDragStart, onDragEnd, onSelect, onSplit, onConversation, onClose, onMoveTab, onMovePane }: {
  pane: Pane; name: string; enabled: boolean; conversations: readonly Choice[]; otherTabs: WorkspaceTab[]; otherPanes: Choice[];
  compact: boolean; canClose: boolean; canSplitPane: boolean; canNewTab: boolean; canMoveToPane(id: string): boolean;
  onDragStart(event: DragEvent<HTMLButtonElement>): void; onDragEnd(): void;
  onSelect(id: string): void; onSplit(id: string | null, side: Direction): void; onConversation(id: string | null): void; onClose(): void;
  onMoveTab(tab?: WorkspaceTab): void; onMovePane(id: string, side: Direction): void;
}) {
  const [menu, setMenu] = useState<PaneMenu | null>(null);
  const contents = useRef<HTMLDivElement>(null);
  if (!enabled && menu) setMenu(null);
  useLayoutEffect(() => {
    if (!menu) return;
    const selector = menu.kind === 'actions' ? 'button:not(:disabled)' : 'button[data-choice]:not(:disabled)';
    (contents.current?.querySelector<HTMLButtonElement>(selector) ?? contents.current?.querySelector('button'))?.focus();
  }, [menu]);
  const run = (action: () => void) => { setMenu(null); action(); };
  const actions: PaneMenu = { kind: 'actions' };
  const label = `패널 메뉴: ${name}`;
  return <Popover open={menu !== null} onOpenChange={open => setMenu(open ? actions : null)}>
    <PopoverTrigger asChild><button type="button" className="project-workspace__handle" title={label} aria-label={label}
      data-workspace-handle={pane.id} tabIndex={enabled ? undefined : -1} draggable={enabled} disabled={!enabled}
      onDragStart={event => { setMenu(null); onDragStart(event); }} onDragEnd={onDragEnd}><Ellipsis size={18} aria-hidden="true"/></button></PopoverTrigger>
    <PopoverContent align="end" className="project-workspace-menu" aria-label={label}>
      <div className="project-workspace-menu__list" ref={contents}>
        {!menu || menu.kind === 'actions' ? <>
          {compact && otherPanes.length > 0 && <button type="button" onClick={() => setMenu({ kind: 'panes' })}>패널 선택</button>}
          {directions.map(({ value, label, icon: Icon }) => <button type="button" key={value} disabled={!canSplitPane}
            onClick={() => setMenu({ kind: 'split', side: value })}><Icon size={15} aria-hidden="true"/>{label}에 패널 열기</button>)}
          <button type="button" onClick={() => setMenu({ kind: 'conversation' })}><MessageSquare size={15} aria-hidden="true"/>대화 바꾸기</button>
          {otherPanes.length > 0 && <button type="button" onClick={() => setMenu({ kind: 'targets' })}>패널 위치 바꾸기</button>}
          {(otherTabs.length > 0 || canNewTab) && <button type="button" onClick={() => setMenu({ kind: 'tabs' })}>탭으로 옮기기</button>}
          <button type="button" disabled={!canClose} onClick={() => run(onClose)}><X size={15} aria-hidden="true"/>패널 닫기</button>
        </> : <>
          <button type="button" className="project-workspace-menu__back" onClick={() => setMenu(actions)}><ChevronLeft size={15} aria-hidden="true"/>패널 메뉴</button>
          {menu.kind === 'conversation' || menu.kind === 'split' ? <>
            <p>{menu.kind === 'split' ? `${directions.find(direction => direction.value === menu.side)?.label}에 열 대화` : '이 패널에 열 대화'}</p>
            <button type="button" data-choice onClick={() => run(() => menu.kind === 'split' ? onSplit(null, menu.side) : onConversation(null))}><Plus size={15} aria-hidden="true"/>새 대화</button>
            <div className="project-workspace-menu__list project-workspace-menu__history">
              {conversations.map(item => <button type="button" key={item.id} data-choice
                aria-current={item.id === pane.conversationId ? 'true' : undefined}
                onClick={() => run(() => menu.kind === 'split' ? onSplit(item.id, menu.side) : onConversation(item.id))}>
                <span>{item.label}</span>{item.id === pane.conversationId && <Check size={15} aria-hidden="true"/>}
              </button>)}
            </div>
          </> : menu.kind === 'tabs' ? <>
            {otherTabs.map(tab => <button type="button" data-choice key={tab.id} disabled={!canSplit(tab.root, tab.focusedPaneId)}
              onClick={() => run(() => onMoveTab(tab))}>{tab.name}</button>)}
            <button type="button" data-choice disabled={!canNewTab} onClick={() => run(() => onMoveTab())}><Plus size={15} aria-hidden="true"/>새 탭으로 옮기기</button>
          </> : menu.kind === 'position' ? <>
            <p>{menu.target.label} 기준</p>
            {directions.map(({ value, label, icon: Icon }) => <button type="button" key={value} data-choice
              onClick={() => run(() => onMovePane(menu.target.id, value))}><Icon size={15} aria-hidden="true"/>{label}으로 이동</button>)}
          </> : <>
            {menu.kind === 'targets' && <p>옮길 위치의 기준 패널</p>}
            {otherPanes.map(item => <button type="button" data-choice key={item.id} disabled={menu.kind === 'targets' && !canMoveToPane(item.id)} onClick={() => {
              if (menu.kind === 'targets') setMenu({ kind: 'position', target: item });
              else run(() => onSelect(item.id));
            }}>{item.label}</button>)}
          </>}
        </>}
      </div>
    </PopoverContent>
  </Popover>;
}
