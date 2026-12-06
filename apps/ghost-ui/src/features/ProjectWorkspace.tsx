import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Columns2, List, Merge, Plus, X } from 'lucide-react';
import { Button, ContextMenu, ContextMenuAction, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, Popover, PopoverContent, PopoverTrigger } from '../ui';
import { useCompact, useTouch } from '../ui/adaptive';
import { isMac } from '../ui/keys';
import { createTab, MAX_WORKSPACE_DEPTH, MAX_WORKSPACE_PANES, MAX_WORKSPACE_TABS, MIN_WORKSPACE_SPLIT_SHARE, panes, placeWorkspaceTab, readSavedWorkspace, readWorkspace, removePane, resizeSplit, splitPane, writeWorkspace, workspaceStorageKey, type Direction, type Layout, type Pane, type Workspace, type WorkspaceTab } from './projectWorkspaceLayout';
import { allowWorkspaceWindows, closeWorkspaceWindow, openWorkspaceWindow, returnWorkspaceWindow } from './projectWorkspaceWindows';
import './project-workspace.css';

type Props = {
  scopeId: string;
  conversations: readonly ConversationChoice[];
  routeConversationId: string | null;
  requestDraft: boolean;
  active: boolean;
  pickerHost: HTMLElement | null;
  singlePaneMenuHost?(pane: Pane): HTMLElement | null;
  allowWindows?: boolean;
  emptyPaneLabel?: string;
  /** Set only inside a detached tab window: this shell owns exactly that tab. */
  windowTabId?: string;
  onActivate(action: () => void): void;
  onConversationChange(id: string | null): void;
  renderPane(pane: Pane, focused: boolean, visible: boolean, bindConversation: (id: string) => void): ReactNode;
  focusedConversationRef: RefObject<string | null>;
};

type Box = { x: number; y: number; width: number; height: number };
type Size = Pick<Box, 'width' | 'height'>;
type Minimum = Size & ({ kind: 'pane' } | { kind: 'split'; first: Minimum; second: Minimum });
type Divider = { id: string; depth: number; horizontal: boolean; box: Box; span: number; ratio: number; min: number; max: number };
type Resize = { id: string; ratio: number };

const PANE_MIN = { width: 264, height: 200 };
const DIVIDER = 1;
const COMPACT_WIDTH = 600;
const splitShortcut = (below: boolean) => isMac ? `⌘⌥${below ? '⇧' : ''}\\` : `Ctrl+Alt+${below ? 'Shift+' : ''}\\`;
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

function windowLayout(workspace: Workspace, windowId?: string): WorkspaceTab | undefined {
  return windowId === undefined
    ? workspace.tabs.find(item => item.id === workspace.activeId && !item.detached) ?? workspace.tabs.find(item => !item.detached)
    : workspace.tabs.find(item => item.id === windowId && item.detached);
}

function focusedPane(layout: WorkspaceTab | undefined): Pane | undefined {
  return layout && panes(layout.root).find(pane => pane.id === layout.focusedPaneId);
}

function openConversation(workspace: Workspace, id: string | null, windowId?: string): Workspace {
  const layout = windowLayout(workspace, windowId);
  if (!layout) {
    if (windowId !== undefined || workspace.tabs.length >= MAX_WORKSPACE_TABS) return workspace;
    const created = createTab(id);
    return { tabs: [...workspace.tabs, created], activeId: created.id };
  }
  const existing = panes(layout.root).find(pane => pane.conversationId === id);
  return updateTab(workspace, layout.id, item => {
    if (existing) return existing.id === item.focusedPaneId ? item : { ...item, focusedPaneId: existing.id };
    const root = bindPane(item.root, item.focusedPaneId, id);
    return root === item.root ? item : withRoot(item, root);
  });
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

function readStored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

export function ProjectWorkspace(props: Props) {
  return <ScopeWorkspace key={props.scopeId} {...props}/>;
}

function ScopeWorkspace({ scopeId, conversations, routeConversationId, requestDraft, active, pickerHost, singlePaneMenuHost, onActivate, onConversationChange, focusedConversationRef, renderPane, windowTabId, allowWindows = true, emptyPaneLabel = '새 대화' }: Props) {
  const [workspace, setWorkspace] = useState(() => readWorkspace(scopeId, requestDraft ? null : routeConversationId ?? conversations[0]?.id));
  const current = useRef(workspace);
  const savedRaw = useRef<string | null | undefined>(undefined);
  if (savedRaw.current === undefined) savedRaw.current = readStored(workspaceStorageKey(scopeId));
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [resizeDraft, setResizeDraft] = useState<Resize | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const compactScreen = useCompact();
  const windowMode = windowTabId !== undefined;
  const canOpenWindows = useMemo(allowWorkspaceWindows, []) && allowWindows;
  const layout = windowLayout(workspace, windowTabId);
  const root = layout?.root;
  const leaves = useMemo(() => root ? panes(root) : [], [root]);
  const focused = layout && leaves.find(item => item.id === layout.focusedPaneId);
  const minimum = useMemo(() => root ? measure(root) : null, [root]);
  const compact = compactScreen || !root || size.width < Math.max(COMPACT_WIDTH, minimum?.width ?? 0) || size.height < (minimum?.height ?? 0);
  const geometry = useMemo(() => root && minimum && active && !compact ? layoutBoxes(root, minimum, size, resizeDraft) : null, [active, compact, root, minimum, size, resizeDraft]);
  const names = useMemo(() => new Map(conversations.map(item => [item.id, item.label])), [conversations]);
  const nameFor = (pane: Pane) => pane.conversationId === null ? emptyPaneLabel : names.get(pane.conversationId) ?? (allowWindows ? '열 수 없는 대화' : '코딩 대화');

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!active || !element) return;
    const sizeOf = (width: number, height: number) => setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    sizeOf(element.clientWidth, element.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) sizeOf(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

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

  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === workspaceStorageKey(scopeId)) syncFromStorage(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scopeId]);

  function persist(next: Workspace) {
    if (next === current.current) return;
    current.current = next;
    setWorkspace(next);
    if (writeWorkspace(scopeId, next)) { savedRaw.current = readStored(workspaceStorageKey(scopeId)); setNotice(null); }
    else setNotice('패널 배치를 저장하지 못했어요.');
  }

  const selectAddress = useEffectEvent((id: string | null) => {
    persist(openConversation(syncFromStorage(), id, windowTabId));
  });
  useLayoutEffect(() => {
    if (!active) return;
    if (requestDraft) selectAddress(null);
    else if (routeConversationId !== null) selectAddress(routeConversationId);
  }, [active, requestDraft, routeConversationId]);
  useLayoutEffect(() => {
    focusedConversationRef.current = focused?.conversationId ?? null;
  }, [focused, focusedConversationRef]);

  function focusPane(id: string) {
    canvas.current?.querySelector<HTMLElement>(`[data-workspace-pane="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  function change(update: (value: Workspace) => Workspace, moveFocus = false) {
    const action = () => {
      const previous = syncFromStorage();
      const next = update(previous);
      persist(next);
      const before = focusedPane(windowLayout(previous, windowTabId));
      const after = focusedPane(windowLayout(next, windowTabId));
      if (!windowMode && (!active || before?.id !== after?.id || before?.conversationId !== after?.conversationId)) {
        onConversationChange(after?.conversationId ?? null);
      }
      if (moveFocus && after) requestAnimationFrame(() => focusPane(after.id));
    };
    if (active) action();
    else onActivate(action);
  }

  function selectPane(id: string, moveFocus = false) {
    if (layout) change(value => updateTab(value, layout.id, item => item.focusedPaneId === id ? item : { ...item, focusedPaneId: id }), moveFocus);
  }

  function addSplit(paneId: string, side: Direction) {
    if (!layout || !canSplit(layout.root, paneId)) return;
    change(value => updateTab(value, layout.id, item => {
      const pane: Pane = { kind: 'pane', id: crypto.randomUUID(), conversationId: null };
      const root = splitPane(item.root, paneId, pane, side);
      return root === item.root ? item : withRoot(item, root, pane.id);
    }), true);
  }

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!focused || !layout || event.defaultPrevented || event.repeat || event.isComposing ||
      !event.altKey || (isMac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) || event.code !== 'Backslash') return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]')) return;
    if (!canSplit(layout.root, focused.id)) return;
    event.preventDefault();
    addSplit(focused.id, event.shiftKey ? 'down' : 'right');
  });
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active]);


  async function detach(id: string) {
    const value = syncFromStorage();
    const marked = placeWorkspaceTab(value, id, true);
    if (marked === value) return;
    if (!writeWorkspace(scopeId, marked)) { setNotice('패널 배치를 저장하지 못해 새 창을 열지 않았어요.'); return; }
    syncFromStorage();
    try {
      await openWorkspaceWindow(scopeId, id);
      onConversationChange(focusedPane(windowLayout(current.current))?.conversationId ?? null);
    } catch (reason) {
      persist(placeWorkspaceTab(syncFromStorage(), id, false));
      setNotice(reason instanceof Error ? reason.message : String(reason));
    }
  }

  const detached = windowMode ? [] : workspace.tabs.filter(item => item.detached);
  const picker = <div className="project-workspace-tools">
    <ConversationPicker conversations={conversations} currentId={focused?.conversationId}
      onOpen={id => change(value => openConversation(value, id, windowTabId), true)}/>
    {detached.length > 0 && <DetachedTabs tabs={detached}
      tabName={item => { const pane = focusedPane(item); return pane ? nameFor(pane) : '프로젝트 대화'; }}
      canReopen={canOpenWindows} onReopen={id => void openWorkspaceWindow(scopeId, id).catch(reason => setNotice(reason instanceof Error ? reason.message : String(reason)))}
      onMerge={id => change(value => placeWorkspaceTab(value, id, false), true)}/>}
  </div>;
  return <>
    {pickerHost && createPortal(picker, pickerHost)}
    <div className="project-workspace" ref={canvas} hidden={!active} data-compact={compact || undefined} aria-label="프로젝트 대화">
      {layout && leaves.map((pane, index) => {
        const isFocused = focused?.id === pane.id;
        const visible = active && (!compact || isFocused);
        const name = nameFor(pane);
        const allowSplit = canSplit(layout.root, pane.id);
        return <PaneView key={pane.id} pane={pane} visible={visible} focused={isFocused}
          name={leaves.length > 1 ? `${name} · 패널 ${index + 1}` : name} heading={leaves.length > 1 ? name : undefined}
          menuHost={leaves.length === 1 ? singlePaneMenuHost?.(pane) : undefined} box={geometry?.boxes.get(pane.id)} renderPane={renderPane}
          onSelect={() => { if (!isFocused) selectPane(pane.id); }}
          bindConversation={id => {
            const value = syncFromStorage();
            const owner = value.tabs.find(item => panes(item.root).some(leaf => leaf.id === pane.id && leaf.conversationId === pane.conversationId));
            if (!owner) return;
            persist(updateTab(value, owner.id, item => withRoot(item, bindPane(item.root, pane.id, id))));
            if (active && !windowMode && focusedPane(windowLayout(value))?.id === pane.id) onConversationChange(id);
          }}
          commands={<>
            {directions.map(({ value, label, icon: Icon }) => <ContextMenuItem key={value} disabled={!allowSplit} icon={<Icon/>}
              shortcut={value === 'right' ? splitShortcut(false) : value === 'down' ? splitShortcut(true) : undefined}
              onSelect={() => addSplit(pane.id, value)}>{label}에 패널 열기</ContextMenuItem>)}
            {leaves.length > 1 && <>
              <ContextMenuSeparator/>
              {compact && leaves.filter(item => item.id !== pane.id).map(item => <ContextMenuItem key={item.id}
                onSelect={() => selectPane(item.id, true)}>전환: {nameFor(item)}</ContextMenuItem>)}
              <ContextMenuItem icon={<X/>} onSelect={() => change(value => updateTab(value, layout.id, item => {
                const root = removePane(item.root, pane.id);
                if (!root) return item;
                if (item.focusedPaneId !== pane.id) return withRoot(item, root);
                const ordered = panes(item.root);
                const index = ordered.findIndex(leaf => leaf.id === pane.id);
                return withRoot(item, root, (ordered[index - 1] ?? ordered[index + 1])?.id);
              }), true)}>패널 닫기</ContextMenuItem>
            </>}
            {(windowMode || canOpenWindows) && <>
              <ContextMenuSeparator/>
              {windowMode ? <ContextMenuItem icon={<Merge/>} onSelect={() => void returnWorkspaceWindow(scopeId, layout.id)
                .catch(reason => setNotice(reason instanceof Error ? reason.message : String(reason)))}>원래 창으로 합치기</ContextMenuItem>
                : <ContextMenuItem icon={<AppWindow/>} onSelect={() => void detach(layout.id)}>이 배치를 새 창으로 분리</ContextMenuItem>}
            </>}
          </>}/>;
      })}
      {!layout && <div className="project-workspace__away" role="status">
        <p>{windowMode ? '이 창에서 대화를 열 수 없습니다.' : '이 배치는 다른 창에 있어요.'}</p>
        {windowMode && <Button variant="outline" onClick={() => { void closeWorkspaceWindow().catch(reason => setNotice(reason instanceof Error ? reason.message : String(reason))); }}>이 창 닫기</Button>}
      </div>}
      {notice && <p className="project-workspace-notice" role="status">{notice}</p>}
      {layout && geometry?.dividers.map(divider => <SplitDivider key={divider.id} divider={divider}
        onPreview={setResizeDraft} onResize={ratio => change(value => updateTab(value, layout.id, item => {
          const root = resizeSplit(item.root, divider.id, ratio);
          return root === item.root ? item : withRoot(item, root);
        }))}/>)}
    </div>
  </>;
}
 
function PaneView({ pane, name, heading, visible, focused, menuHost, box, commands, renderPane, bindConversation, onSelect }: {
  pane: Pane; name: string; heading?: string; visible: boolean; focused: boolean; menuHost?: HTMLElement | null; box?: Box; commands: ReactNode;
  renderPane: Props['renderPane']; bindConversation(id: string): void; onSelect(): void;
}) {
  const touch = useTouch();
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const section = <section className="project-workspace__pane" aria-label={name} hidden={!visible} style={box ? position(box) : undefined}
    data-workspace-pane={pane.id} data-focused={focused || undefined} tabIndex={-1}
    onFocusCapture={event => { if (event.currentTarget.contains(event.target)) onSelect(); }}
    onPointerDownCapture={event => { if (event.target instanceof Node && event.currentTarget.contains(event.target)) onSelect(); }}>
    {heading ? <header className="project-workspace__pane-head"><span title={heading}>{heading}</span><ContextMenuAction label="패널 더 보기"/></header>
      : touch && visible && (menuHost
        ? createPortal(<ContextMenuAction label="패널 더 보기" icon={<Columns2 size={16} aria-hidden="true"/>}/>, menuHost)
        : <div className="project-workspace__touch-actions"><ContextMenuAction label="패널 더 보기"/></div>)}
    <div className="project-workspace__pane-content" onContextMenu={event => {
      if (event.target instanceof Element && event.target.closest('textarea, input, [contenteditable], a')) event.stopPropagation();
    }}>
      {(opened || visible) && renderPane(pane, focused, visible, bindConversation)}
    </div>
  </section>;
  return <ContextMenu>
    {touch ? section : <ContextMenuTrigger asChild>{section}</ContextMenuTrigger>}
    <ContextMenuContent aria-label="패널 메뉴">{commands}</ContextMenuContent>
  </ContextMenu>;
}
function ConversationPicker({ conversations, currentId, onOpen }: {
  conversations: readonly ConversationChoice[]; currentId?: string | null; onOpen(id: string | null): void;
}) {
  const [open, setOpen] = useState(false);
  const select = (id: string | null) => { setOpen(false); onOpen(id); };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button variant="ghost" className="project-workspace-picker" aria-label="대화 목록" title="대화 목록">
      <List size={16} aria-hidden="true"/><span>대화 목록</span>
    </Button></PopoverTrigger>
    <PopoverContent align="end" className="project-workspace-menu project-workspace-menu--picker" aria-label="대화 목록">
      <div className="project-workspace-menu__list">
        <button type="button" onClick={() => select(null)}><Plus size={15} aria-hidden="true"/>새 대화</button>
      </div>
      <ConversationChoices conversations={conversations} currentId={currentId} label="프로젝트 대화" onOpen={select}/>
    </PopoverContent>
  </Popover>;
}

type ConversationChoice = { id: string; label: string; title: string; ghost: string };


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


function ConversationChoices({ conversations, currentId, label, onOpen }: {
  conversations: readonly ConversationChoice[]; currentId?: string | null; label: string; onOpen(id: string): void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const choices = term ? conversations.filter(item => item.label.toLocaleLowerCase().includes(term)) : conversations;
  return <section className="project-workspace-menu__list project-workspace-choices" aria-label={label}>
    <p>{label}</p>
    {conversations.length > 0 && <input type="search" aria-label="대화 검색" placeholder="대화 검색" value={query} onChange={event => setQuery(event.target.value)}/>}
    <div className="project-workspace-menu__list project-workspace-menu__history">
      {choices.map(item => <button type="button" data-choice key={item.id} aria-label={item.label} aria-current={item.id === currentId ? 'true' : undefined}
        onClick={() => onOpen(item.id)}>
        <span className="project-workspace-history__copy"><strong>{item.title}</strong><small>{item.ghost}</small></span>
        {item.id === currentId && <Check size={15} aria-hidden="true"/>}
      </button>)}
      {choices.length === 0 && <p>{term ? '검색 결과가 없어요.' : '아직 저장된 대화가 없어요.'}</p>}
    </div>
  </section>;
}
function DetachedTabs({ tabs, tabName, canReopen, onReopen, onMerge }: {
  tabs: WorkspaceTab[]; tabName(tab: WorkspaceTab): string; canReopen: boolean; onReopen(tabId: string): void; onMerge(tabId: string): void;
}) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button variant="ghost" size="icon" aria-label="다른 창" title="다른 창"><AppWindow size={15} aria-hidden="true"/></Button></PopoverTrigger>
    <PopoverContent align="end" className="project-workspace-menu" aria-label="다른 창">
      <div className="project-workspace-menu__list">
        {tabs.map(tab => <div className="project-workspace-detached-row" key={tab.id}>
          <button type="button" data-workspace-detached-tab={tab.id} disabled={!canReopen} title={canReopen ? '창 다시 열기' : undefined}
            onClick={() => { setOpen(false); onReopen(tab.id); }}><span>{tabName(tab)}</span></button>
          <button type="button" data-workspace-detached-merge={tab.id} aria-label={`${tabName(tab)} 원래 창으로 합치기`} title="원래 창으로 합치기"
            onClick={() => { setOpen(false); onMerge(tab.id); }}><Merge size={14} aria-hidden="true"/></button>
        </div>)}
      </div>
    </PopoverContent>
  </Popover>;
}
