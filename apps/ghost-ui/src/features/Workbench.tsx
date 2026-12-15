import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { GitBranch, GitCompare, PanelLeftOpen, Plus, SquareTerminal, X } from 'lucide-react';
import type { CodingSession as Session, CodingSessionCreate, Ghost, Scope, Work, WorkbenchState } from '@ghost/contract';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StateGlyph } from '../components/agent';
import { HostError } from '../host/client';
import { useHost } from '../host/context';
import { Button, InlineError, Popover, PopoverContent, PopoverTrigger, SkeletonChat, SkeletonRows } from '../ui';
import { shortcut } from '../ui/keys';
import { routeLabels, uiTerms } from '../uiText';
import { AgentLaunch, type Launch } from './AgentLaunch';
import { CodingSession } from './CodingSession';
import { CodingSessionChanges } from './CodingSessionChanges';
import { codingError } from './CodingSessionModel';
import { useWorkbenchAttention, type Attention } from './WorkbenchAttention';
import { WorkbenchChanges } from './WorkbenchChanges';
import { AgentState, PaneHead, StateWord, agentStateLabel, type PaneActions } from './WorkbenchPane';
import { AGENT_DRAG, WorkbenchRail } from './WorkbenchRail';
import { WorkbenchTerminal } from './WorkbenchTerminal';
import { useNow } from './time';
import { foldedAgents, STALE_MS } from './workbenchFold';
import { close, emptyLayout, LAUNCH, loadLayout, prune, resize, saveLayout, show, split, type Layout } from './workbenchLayout';
import { projectAgents, sessionProject, type ProjectAgent } from './workbenchProjects';
import { useBrowserDock } from './BrowserDock';
import { workbenchPath, workbenchSessionPath } from './workbenchRoute';
import { resolveSessionLink } from './workbenchSessionLink';
import './Workbench.css';
import './CodingSession.css';

type Dialog =
  | { type: 'folderChanges'; root: string }
  | { type: 'agentChanges'; sessionId: string; trigger: HTMLButtonElement }
  | { type: 'deleteAgent' | 'closeSession'; sessionId: string; title: string };

const ATTENTION_PRIORITY: Record<Attention, number> = { done: 1, failed: 2, waiting: 3 };
const RAIL_KEY = 'ghost.workbench.rail';
const layoutKey = (scopeId: string | null) => scopeId ?? '';

export function Workbench({ scopes, works, ghosts, compact, scopeId, detail, sessionId, navigate, onProjectSignals, inProject, projectFolderHost, projectPaneMenu }: {
  scopes: readonly Scope[]; works: readonly Work[]; ghosts: readonly Ghost[]; compact: boolean;
  scopeId: string | null | undefined;
  onProjectSignals(signals: ReadonlyMap<string | null, Attention | undefined>): void;
  inProject: boolean;
  projectFolderHost?: HTMLDivElement | null;
  projectPaneMenu?: ReactNode;
  /** Phone: an agent or the launch pad is on screen; otherwise the roster is. */
  detail: boolean; sessionId: string | null; navigate(path: string, options?: { replace?: boolean }): void;
}) {
  const { client } = useHost();
  const [state, setState] = useState<WorkbenchState | null>(null);
  const latest = useRef<WorkbenchState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sessionLink, setSessionLink] = useState<{ id: string; scopeId?: string | null; error?: string } | null>(null);
  const [revision, reload] = useState(0);
  const [queued, setQueued] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [terminalRequests, setTerminalRequests] = useState<ReadonlyMap<string, { cwd: string; trigger: HTMLButtonElement }>>(() => new Map());
  const [railHidden, setRailHidden] = useState(() => { try { return localStorage.getItem(RAIL_KEY) === 'hidden'; } catch { return false; } });
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const [changeRevisions, setChangeRevisions] = useState<Record<string, number>>({});
  const [dropHint, setDropHint] = useState<{ index: number; side: 'split' | 'replace' } | null>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const rosterRef = useRef<HTMLElement>(null);
  const rosterScroll = useRef(new Map<string | null, number>());
  const [folders, setFolders] = useState<{ scopeId: string; revision: string; paths: string[] } | null>(null);
  const busy = queued > 0;
  const now = useNow();
  const loaded = state !== null;
  const single = compact || inProject;
  const roster = compact && !detail;
  const singleLaunch = single && detail && sessionId === null;

  const selected = scopeId !== undefined ? scopeId : state?.focus ? state.focus.scopeId : scopes[0]?.id ?? null;
  const linked = sessionId !== null && sessionLink?.id === sessionId && sessionLink.scopeId === selected && !sessionLink.error;
  const loadingLink = sessionId !== null && !linked && (sessionLink?.id !== sessionId || !sessionLink.error);
  const settleEntry = useEffectEvent(() => navigate(workbenchPath(selected, detail ? 'launch=1' : ''), { replace: true }));
  useEffect(() => { if (loaded && scopeId === undefined && sessionId === null) settleEntry(); }, [loaded, scopeId, sessionId]);
  useLayoutEffect(() => {
    if (roster && loaded && rosterRef.current) rosterRef.current.scrollTop = rosterScroll.current.get(selected) ?? 0;
  }, [roster, loaded, selected]);
  const scope = scopes.find(item => item.id === selected);
  const scopePaths = JSON.stringify(scope?.paths ?? []);
  const launchFolders = folders?.scopeId === selected && folders.revision === scopePaths ? folders.paths : scope?.paths ?? [];
  const workMap = useMemo(() => new Map(works.map(work => [work.id, work])), [works]);
  const ghostMap = useMemo(() => new Map(ghosts.map(ghost => [ghost.id, { id: ghost.id, name: ghost.name }])), [ghosts]);

  const stored = layouts[layoutKey(selected)];
  const layout = stored ?? emptyLayout;
  const activeId = layout.panes[layout.active] ?? null;
  const displayedId = single && detail ? singleLaunch ? LAUNCH : linked ? sessionId : null : activeId;
  const activeSession = inProject ? linked ? sessionId : null : activeId && activeId !== LAUNCH ? activeId : null;
  const { sessions, attention, observer, listed: sessionsListed, setShowPicker } = useWorkbenchAttention(state?.agents ?? null, activeSession);
  // The session list feeds Ghost-started agents and the project's earlier sessions.
  useEffect(() => setShowPicker(true), [setShowPicker]);

  const rows = useMemo(() => (state ? projectAgents(state.agents, sessions, workMap, scopes) : []).filter(row => {
    if (row.listed) return true;
    const session = sessions.get(row.sessionId);
    return Boolean(session && (session.state !== 'closed' || now - session.updatedAt < STALE_MS));
  }), [state, sessions, workMap, scopes, now]);
  const projectRows = rows.filter(row => row.scopeId === selected);
  const folded = foldedAgents(projectRows, sessions, attention, activeSession, now);
  const listedIds = new Set(state?.agents.map(agent => agent.sessionId));
  const earlier = [...sessions.values()].filter(session => !session.ghostId && (inProject || !listedIds.has(session.id))
    && (rows.find(row => row.sessionId === session.id)?.scopeId ?? sessionProject(session, workMap, scopes)) === selected).sort((a, b) => b.updatedAt - a.updatedAt);
  // A folder can be shared by more than one project; the live session's cwd is what matters.
  const busyFolders = new Set([...sessions.values()].filter(session => !session.repo && (session.state === 'working' || session.state === 'waiting'))
    .map(session => session.cwd));

  const { signals, review } = useMemo(() => {
    const signals = new Map<string | null, Attention | undefined>();
    const review: ReviewItem[] = [];
    for (const row of rows) {
      const phase = sessions.get(row.sessionId)?.state;
      if (phase === 'waiting' || phase === 'failed') review.push({ row, state: phase });
      const signal = phase === 'waiting' || phase === 'failed' ? phase
        : phase === 'idle' && attention.get(row.sessionId) === 'done' ? 'done' : undefined;
      const prior = signals.get(row.scopeId);
      if (!prior || (signal && ATTENTION_PRIORITY[signal] > ATTENTION_PRIORITY[prior])) signals.set(row.scopeId, signal);
    }
    // 확인 필요 offers waiting agents before failed ones, in list order otherwise.
    review.sort((a, b) => Number(a.state !== 'waiting') - Number(b.state !== 'waiting'));
    return { signals, review };
  }, [rows, sessions, attention]);
  useEffect(() => { if (loaded) onProjectSignals(signals); }, [loaded, onProjectSignals, signals]);

  // Match the visible pane order in the DOM without remounting a pane on selection.
  const mounted = inProject ? displayedId ? [displayedId] : []
    : new Set([...layout.panes, ...projectRows.filter(row => !folded.has(row.sessionId)).map(row => row.sessionId), ...(singleLaunch ? [LAUNCH] : [])]);
  const browserDock = useBrowserDock();
  const setBrowserCoding = browserDock?.setCoding;
  const narrowRail = railHidden || browserDock?.visible;
  const codingTarget = activeSession && !sessions.get(activeSession)?.ghostId ? activeSession : null;
  useEffect(() => {
    setBrowserCoding?.(codingTarget);
    return () => setBrowserCoding?.(null);
  }, [codingTarget, setBrowserCoding]);
  const projectFolder = launchFolders[0];
  // A shell belongs to the pane and folder explicitly requested, not the latest focus or session snapshot.
  const folderOf = (id: string) => (id !== LAUNCH && sessions.get(id)?.cwd) || projectFolder;
  const terminalSlot = (id: string) => id === LAUNCH ? `project:${selected ?? '-'}` : `session:${id}`;
  const compactTerminal = compact && displayedId !== null && terminalRequests.has(terminalSlot(displayedId));

  function setLayout(update: (current: Layout) => Layout, scopeId = selected) {
    setLayouts(all => {
      const key = layoutKey(scopeId);
      const current = all[key] ?? emptyLayout;
      const next = update(current);
      return next === current ? all : { ...all, [key]: next };
    });
  }

  // A project's panes come back as the owner left them; a first visit opens the agent the Host remembers, else a launch pad.
  useEffect(() => {
    if (!state || inProject) return;
    const key = layoutKey(selected);
    if (layouts[key]) return;
    let restored = loadLayout(selected);
    const remembered = state.focus?.scopeId === selected ? state.focus.sessionId : null;
    if (remembered && !restored.panes.includes(remembered)) restored = show(restored, remembered);
    if (!restored.panes.length) {
      const first = projectRows.find(row => !folded.has(row.sessionId));
      restored = show(restored, first?.sessionId ?? LAUNCH);
    }
    setLayouts(all => all[key] ? all : { ...all, [key]: restored });
  }, [state, selected, layouts, projectRows, folded, inProject]);

  useEffect(() => { if (!inProject && layouts[layoutKey(selected)]) saveLayout(selected, layout); }, [selected, layout, layouts, inProject]);

  // Panes of sessions that no longer exist close once the session list has loaded.
  useEffect(() => {
    if (!sessionsListed || inProject) return;
    setLayout(current => prune(current, id => sessions.has(id)));
  }, [sessionsListed, sessions, selected, inProject]);

  // The route owns project selection; the Host remembers the project and its active agent for next time.
  const syncFocus = useEffectEvent((id: string | null) => {
    showFailure(enqueue(async () => {
      const focus = latest.current?.focus;
      if (focus?.scopeId === selected && (!id || focus.sessionId === id)) return;
      await change('focus', 'POST', { scopeId: selected, ...(id ? { sessionId: id } : {}) });
    }));
  });
  const activeKnown = activeSession !== null && sessions.has(activeSession);
  useEffect(() => {
    if (!loaded || scopeId === undefined || loadingLink || inProject) return;
    syncFocus(activeKnown ? activeSession : null);
  }, [loaded, scopeId, loadingLink, activeKnown, activeSession, inProject]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    void client.workbench(controller.signal).then(snapshot => {
      if (!controller.signal.aborted) apply(snapshot);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(codingError(reason, '작업대를 불러오지 못했습니다.'));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, revision]);

  // A project's folders as a new agent sees them: the first selected path stays first.
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void client.workbenchFolders(selected, controller.signal).then(paths => {
      if (!controller.signal.aborted) setFolders({ scopeId: selected, revision: scopePaths, paths });
    }).catch(() => { /* The project's own paths still serve. */ });
    return () => controller.abort();
  }, [client, selected, scopePaths]);

  const activateSession = useEffectEvent((id: string, signal: AbortSignal) => {
    if (linked) return;
    void enqueue(async () => {
      if (signal.aborted) return;
      const session = await client.codingSession(id, signal);
      if (signal.aborted) return;
      const action = resolveSessionLink(latest.current!, session, sessionProject(session, workMap, scopes));
      if (action) await change(action.path, 'POST', action.fields);
      if (signal.aborted) return;
      const destination = latest.current!.focus!.scopeId;
      observer(session);
      if (!inProject) setLayout(current => show(current === emptyLayout ? loadLayout(destination) : current, id), destination);
      setSessionLink({ id, scopeId: destination });
      if (scopeId !== destination) navigate(workbenchSessionPath(destination, id), { replace: true });
    }).catch(reason => {
      if (signal.aborted) return;
      setSessionLink({ id, error: reason instanceof HostError && reason.code === 'not_found'
        ? '에이전트를 찾을 수 없습니다.' : codingError(reason, '에이전트를 열지 못했습니다.') });
    });
  });
  useEffect(() => {
    if (sessionId === null) { setSessionLink(null); return; }
    if (!loaded) return;
    const controller = new AbortController();
    activateSession(sessionId, controller.signal);
    return () => controller.abort();
  }, [client, loaded, scopeId, sessionId]);

  useEffect(() => {
    if (single) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'b') return;
      event.preventDefault();
      toggleRail();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [single]);

  function toggleRail() {
    setRailHidden(hidden => {
      try { localStorage.setItem(RAIL_KEY, hidden ? 'shown' : 'hidden'); } catch { /* The choice still holds for this visit. */ }
      return !hidden;
    });
  }

  function apply(snapshot: WorkbenchState) {
    if (latest.current && latest.current.version > snapshot.version) return;
    latest.current = snapshot;
    setState(snapshot);
  }

  function enqueue(run: () => Promise<void>) {
    setQueued(count => count + 1);
    setError('');
    const result = queue.current.catch(() => {}).then(run).finally(() => setQueued(count => count - 1));
    queue.current = result;
    return result;
  }

  async function change(path: string, method: 'POST' | 'PATCH' | 'DELETE', fields: Record<string, unknown>) {
    if (!latest.current) throw new Error('작업대를 아직 불러오지 못했습니다.');
    try {
      apply(await client.changeWorkbench(path, method, { ...fields, version: latest.current.version }));
    } catch (reason) {
      if (reason instanceof HostError && reason.code === 'conflict') {
        try { apply(await client.workbench()); } catch { /* Keep the original refusal visible. */ }
      }
      throw reason;
    }
  }

  function mutate(path: string, method: 'POST' | 'PATCH' | 'DELETE', fields: Record<string, unknown> = {}) {
    return enqueue(() => change(path, method, fields));
  }

  function showFailure(result: Promise<unknown>) {
    void result.catch(reason => setError(codingError(reason, '작업대를 바꾸지 못했습니다.')));
  }

  function openAgent(id: string, beside = false) {
    setLayout(current => beside ? split(current, id) : show(current, id));
    if (compact) navigate(workbenchSessionPath(selected, id));
    else if (sessionId) navigate(workbenchPath(selected), { replace: true });
  }

  function openAttention(target: ProjectAgent) {
    if (target.scopeId === selected) {
      openAgent(target.sessionId);
      return;
    }
    navigate(workbenchSessionPath(target.scopeId, target.sessionId));
  }

  const [restart, setRestart] = useState<{ scope: string | null; folder: string | null }>();
  function newAgent(beside = false, previous?: Session) {
    setRestart(previous ? { scope: selected, folder: previous.repo || /\/sandbox-[a-f0-9]{12}$/.test(previous.cwd) ? projectFolder ?? null : previous.cwd } : undefined);
    if (inProject) { navigate(workbenchPath(selected, 'launch=1')); return; }
    setLayout(current => beside ? split(current, LAUNCH) : show(current, LAUNCH));
    if (compact) navigate(workbenchPath(selected, 'launch=1'));
    else if (sessionId) navigate(workbenchPath(selected), { replace: true });
  }

  // A launch pad gives way to the agent it started; on a phone that screen replaces the pad in history, so Back lands on the roster.
  const replaceLaunch = (id: string) => {
    if (inProject) {
      navigate(workbenchSessionPath(selected, id), { replace: true });
      return;
    }
    setLayout(current => {
      const at = current.panes.indexOf(LAUNCH);
      if (current.panes.includes(id)) return at < 0 ? { ...current, active: current.panes.indexOf(id) } : close({ ...current, active: current.panes.indexOf(id) }, at);
      if (at < 0) return show(current, id);
      const panes = current.panes.slice();
      panes[at] = id;
      return { ...current, panes, active: at };
    });
    if (compact) navigate(workbenchSessionPath(selected, id), { replace: true });
  };

  async function launch({ prompt, place, choice }: Launch) {
    const input: CodingSessionCreate = {
      ...(place.folder ? { cwd: place.folder } : {}),
      ...(choice.model && { model: choice.model }), ...(choice.thinking && { thinking: choice.thinking }),
    };
    const session = await client.createCodingSession(input);
    observer(session);
    await mutate('agents', 'POST', { sessionId: session.id, scopeId: selected });
    const result = await client.promptCodingSession(session.id, prompt);
    replaceLaunch(session.id);
    return result;
  }

  function resume(session: Session) {
    showFailure(mutate('agents', 'POST', { sessionId: session.id, scopeId: selected }).then(() => replaceLaunch(session.id)));
  }

  async function renameAgent(id: string, title: string) {
    try { observer(await client.patchCodingSession(id, { title })); }
    catch (reason) { setError(codingError(reason, '이름을 바꾸지 못했습니다.')); }
  }

  function dropPanes(id: string) {
    for (const key of Object.keys(layouts)) setLayout(current => {
      let next = current;
      for (let at = next.panes.indexOf(id); at >= 0; at = next.panes.indexOf(id)) next = close(next, at);
      return next;
    }, key || null);
    // The agent on a phone screen is gone: the roster is what is left to show.
    if (detail && id === sessionId) navigate(inProject ? `/scopes/${encodeURIComponent(selected!)}?view=work` : workbenchPath(selected), { replace: true });
  }

  function pinAgent(id: string) {
    const row = rows.find(candidate => candidate.sessionId === id);
    showFailure(mutate('agents', 'POST', { sessionId: id, scopeId: row?.scopeId ?? selected }));
  }

  function moveAgent(id: string, scopeId: string | null) {
    const listed = state?.agents.some(agent => agent.sessionId === id);
    const result = listed ? mutate(`agents/${encodeURIComponent(id)}`, 'PATCH', { scopeId }) : mutate('agents', 'POST', { sessionId: id, scopeId });
    showFailure(result.then(() => dropPanes(id)));
  }

  function startResize(index: number, event: ReactPointerEvent<HTMLDivElement>) {
    const width = panesRef.current?.getBoundingClientRect().width;
    if (!width) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    let last = event.clientX;
    const move = (next: PointerEvent) => { const delta = (next.clientX - last) / width; last = next.clientX; setLayout(current => resize(current, index, delta)); };
    const end = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function dragTarget(event: DragEvent<HTMLElement>) {
    const pane = (event.target as Element).closest<HTMLElement>('[data-pane-index]');
    if (!pane) return null;
    const box = pane.getBoundingClientRect();
    const side: 'split' | 'replace' = event.clientX > box.left + box.width * 0.6 ? 'split' : 'replace';
    return { index: Number(pane.dataset.paneIndex), side };
  }

  function toggleTerminal(slot: string, request?: { cwd: string; trigger: HTMLButtonElement }) {
    setTerminalRequests(current => {
      const next = new Map(current);
      if (request) next.set(slot, request);
      else next.delete(slot);
      return next;
    });
  }
  const terminalToggle = (id: string, iconOnly = false, folderOverride?: string | null) => {
    const cwd = folderOverride === undefined ? folderOf(id) : folderOverride;
    const slot = terminalSlot(id);
    const isOpen = terminalRequests.has(slot);
    if (iconOnly && !cwd && !isOpen) return null;
    return <Button variant="ghost" size={iconOnly ? 'icon' : 'sm'} type="button" aria-label="터미널" title="터미널"
      className={iconOnly ? 'aria-pressed:bg-hover-2 aria-pressed:text-ink' : undefined}
      aria-pressed={isOpen} disabled={!cwd && !isOpen}
      onClick={event => toggleTerminal(slot, !isOpen && cwd ? { cwd, trigger: event.currentTarget } : undefined)}>
      <SquareTerminal aria-hidden="true"/>{!iconOnly && <span>터미널</span>}
    </Button>;
  };
  const renderTerminal = (id: string) => {
    const slot = terminalSlot(id);
    const request = terminalRequests.get(slot);
    if (!request) return null;
    return <WorkbenchTerminal key={slot} cwd={request.cwd} slot={slot} focusHide={compact && inProject} onHide={() => {
      toggleTerminal(slot);
      // The project pane and its trigger are covered until a phone terminal closes.
      requestAnimationFrame(() => {
        if (request.trigger.isConnected && request.trigger.getAttribute('aria-pressed') === 'false') request.trigger.focus({ preventScroll: true });
      });
    }}/>;
  };

  let sheet = null;
  if (dialog?.type === 'folderChanges') sheet = <WorkbenchChanges key={dialog.root} root={dialog.root} onClose={() => setDialog(null)}/>;
  else if (dialog?.type === 'agentChanges') {
    const { sessionId: id, trigger } = dialog;
    const session = sessions.get(id);
    sheet = <CodingSessionChanges id={id} title={session?.title ?? '에이전트'} branch={session?.branch}
      revision={changeRevisions[id] ?? 0} onClose={() => {
        setDialog(null);
        requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus(); });
      }}/>;
  } else if (dialog?.type === 'deleteAgent') {
    const target = dialog;
    sheet = <ConfirmDialog title="에이전트 삭제" onClose={() => setDialog(null)} confirmLabel="삭제" onConfirm={() => mutate(`agents/${encodeURIComponent(target.sessionId)}`, 'DELETE').then(() => dropPanes(target.sessionId))}>
      <p>‘{target.title}’을 목록에서 삭제합니다. 세션 기록은 남고 새 에이전트 화면의 「이어서 하기」에서 다시 열 수 있습니다.</p>
    </ConfirmDialog>;
  } else if (dialog?.type === 'closeSession') {
    const target = dialog;
    sheet = <ConfirmDialog title="세션 닫기" confirmLabel="세션 닫기" onClose={() => setDialog(null)}
      onConfirm={async () => observer(await client.closeCodingSession(target.sessionId))}>
      <p>‘{target.title}’에 새 지시를 보낼 수 없게 됩니다. 작업 트리와 브랜치는 그대로 남습니다.</p>
    </ConfirmDialog>;
  }

  const attentionAction = <WorkbenchReview items={review} sessions={sessions} ghosts={ghostMap} scopes={scopes}
    busy={busy} onOpen={openAttention}/>;
  const rail = <WorkbenchRail scopeId={selected} rows={projectRows} folded={folded} activeId={activeId}
    launching={!compact && activeId === LAUNCH} sessions={sessions} attention={attention} ghosts={ghostMap} now={now} busy={busy || !state} canSplit={!compact}
    openAgent={openAgent} newAgent={newAgent}
    renameAgent={renameAgent} removeAgent={id => setDialog({ type: 'deleteAgent', sessionId: id, title: sessions.get(id)?.title ?? '에이전트' })} pinAgent={pinAgent}
    onCollapse={compact ? undefined : toggleRail} attentionAction={attentionAction}
    footer={scope?.paths[0] && <button type="button" className="workbench-git" onClick={() => setDialog({ type: 'folderChanges', root: scope.paths[0]! })}>
      <GitBranch size={16} aria-hidden="true"/>git 변경
    </button>}/>;

  const agentActions = (id: string): PaneActions => {
    const session = sessions.get(id);
    const row = rows.find(candidate => candidate.sessionId === id);
    return {
      rename: title => renameAgent(id, title),
      changes: trigger => setDialog({ type: 'agentChanges', sessionId: id, trigger }),
      closeSession: session && session.state !== 'closed' ? () => setDialog({ type: 'closeSession', sessionId: id, title: session.title }) : undefined,
      remove: row?.listed ? () => setDialog({ type: 'deleteAgent', sessionId: id, title: session?.title ?? '에이전트' }) : undefined,
      pin: row && !row.listed && !session?.workId ? () => pinAgent(id) : undefined,
      move: session?.workId ? undefined : scopeId => moveAgent(id, scopeId),
      openWork: session?.workId ? () => navigate(`/work/${encodeURIComponent(session.workId!)}`) : undefined,
    };
  };
  const scopeOf = (id: string) => rows.find(candidate => candidate.sessionId === id)?.scopeId ?? selected;

  const paneHead = (id: string, index: number) => {
    const closePane = !single && (layout.panes.length > 1 || id === LAUNCH && projectRows.length > 0)
      ? () => setLayout(current => close(current, index)) : undefined;
    const active = !single && layout.panes.length > 1 && index === layout.active;
    if (id === LAUNCH) return <header className="workbench-pane__head">
      <div className="workbench-pane__identity">
        <Plus size={16} aria-hidden="true"/><h2 className="workbench-name">새 에이전트</h2>
        {active && <span className="workbench-pane__current">활성</span>}
      </div>
      {closePane && <div className="workbench-pane__window"><Button variant="ghost" size="icon" type="button" aria-label="패널 닫기" title="패널 닫기" onClick={closePane}><X aria-hidden="true"/></Button></div>}
      <div className="workbench-pane__actions" role="group" aria-label="작업 도구">
        {terminalToggle(id)}
        {!inProject && compact && scope?.paths[0] && <Button variant="ghost" size="icon" type="button" aria-label="git 변경" title="git 변경"
          onClick={() => setDialog({ type: 'folderChanges', root: scope.paths[0]! })}><GitCompare aria-hidden="true"/></Button>}
      </div>
    </header>;
    const session = sessions.get(id);
    const ghost = !inProject && session?.ghostId ? ghostMap.get(session.ghostId) ?? { id: session.ghostId, name: 'Ghost' } : undefined;
    return <PaneHead key={id} session={session} ghost={ghost} attention={attention.get(id)} projects={scopes} currentScopeId={scopeOf(id)}
      fallbackContext={compact && !inProject ? scope?.name ?? uiTerms.noProject : undefined} active={active} onClosePane={closePane}
      actions={agentActions(id)} readingColumn={inProject}>{terminalToggle(id)}{projectPaneMenu}</PaneHead>;
  };

  const paneBody = (id: string, index: number) => id === LAUNCH
    // A launch pad belongs to its project: folder and model picks never carry over to another one.
    ? <AgentLaunch key={selected ?? 'none'} folders={launchFolders} initialFolder={restart?.scope === selected ? restart.folder : undefined} busyFolders={busyFolders} earlier={earlier} disabled={!state} onLaunch={launch} onResume={resume}
      terminal={inProject ? folder => terminalToggle(id, true, folder) : undefined}
      projectFolderHost={projectFolderHost} paneMenu={projectPaneMenu}
      onManageFolders={projectFolderHost === undefined && inProject && selected ? () => navigate(`/scopes/${encodeURIComponent(selected)}?view=settings`) : undefined}/>
    : <CodingSession id={id} onNew={previous => newAgent(false, previous)} onUpdate={observer} readingHeader={inProject ? paneHead(id, index) : undefined}
      changesRevision={value => setChangeRevisions(all => all[id] === value ? all : { ...all, [id]: value })}/>;

  const projectErrorStyle = inProject ? 'bg-transparent px-0' : undefined;
  return <div className="workbench" data-project-agent={inProject || undefined} data-compact={compact || undefined} data-rail={!single && narrowRail ? 'hidden' : undefined}>
    {!inProject && <h1 className="sr-only">{routeLabels.unscopedCoding}</h1>}
    {inProject ? null : compact ? detail && displayedId && paneHead(displayedId, layout.active) : narrowRail ? <aside className="workbench-strip" aria-label="작업대 탐색">
      <Button variant="ghost" size="icon" type="button" aria-label="목록 펼치기" title={`목록 펼치기 · ${shortcut('B')}`} onClick={toggleRail}><PanelLeftOpen aria-hidden="true"/></Button>
      {attentionAction}
      {projectRows.filter(row => !folded.has(row.sessionId)).map(row => {
        const session = sessions.get(row.sessionId);
        return <button key={row.sessionId} type="button" className="workbench-strip__agent" aria-current={row.sessionId === activeId ? 'true' : undefined}
          title={session?.title ?? '에이전트'} onClick={event => openAgent(row.sessionId, event.metaKey || event.ctrlKey)}>
          <span className="sr-only">{session?.title ?? '에이전트'}</span><AgentState state={session?.state} attention={attention.get(row.sessionId)}/>
        </button>;
      })}
      <Button variant="ghost" size="icon" type="button" aria-label="새 에이전트" title="새 에이전트"
        aria-current={activeId === LAUNCH ? 'true' : undefined} className="workbench-strip__agent" disabled={!state} onClick={() => newAgent(false)}><Plus aria-hidden="true"/></Button>
    </aside> : <aside className="workbench-rail" aria-label="작업대 탐색">{rail}</aside>}
    <div className="workbench-main">
      {error && <div className="workbench-error"><InlineError className={projectErrorStyle} onRetry={!state ? () => reload(value => value + 1) : undefined} retryLabel="다시 불러오기">{error}</InlineError></div>}
      {loading && !state && !error && <SkeletonRows label="작업대를 불러오는 중…" className="p-4"/>}
      {loaded && loadingLink && <SkeletonChat label="에이전트를 여는 중…" className="mx-auto max-w-3xl px-4"/>}
      {sessionId !== null && sessionLink?.id === sessionId && sessionLink.error && <div className="workbench-error"><InlineError className={projectErrorStyle}>{sessionLink.error}</InlineError></div>}
      {roster && state && <aside ref={rosterRef} className="workbench-rail" aria-label="작업대 탐색"
        onScroll={event => { rosterScroll.current.set(selected, event.currentTarget.scrollTop); }}>{rail}</aside>}
      {state && <div ref={panesRef} className="workbench-panes" data-split={!single && layout.panes.length > 1 || undefined}
        data-covered={(roster || loadingLink || compactTerminal) || undefined}
        onDragOver={event => {
          if (single || !event.dataTransfer.types.includes(AGENT_DRAG)) return;
          event.preventDefault();
          const target = dragTarget(event);
          setDropHint(hint => hint?.index === target?.index && hint?.side === target?.side ? hint : target);
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropHint(null); }}
        onDrop={event => {
          const id = event.dataTransfer.getData(AGENT_DRAG);
          const target = dragTarget(event);
          setDropHint(null);
          if (!id || !target) return;
          event.preventDefault();
          setLayout(current => (target.side === 'split' ? split : show)({ ...current, active: target.index }, id));
        }}>
        {!single && stored?.panes.length === 0 && !loadingLink && <div className="workbench-empty">
          <Button variant="outline" onClick={() => newAgent()}><Plus aria-hidden="true"/>새 에이전트</Button>
        </div>}
        {[...mounted].map(id => {
          const index = layout.panes.indexOf(id);
          const visible = single ? detail && id === displayedId : index >= 0;
          return <Fragment key={id}><section className="workbench-pane" data-pane-index={visible ? index : undefined} hidden={!visible}
            style={{ flexGrow: layout.sizes[index] ?? 1 }}
            data-active={(!single && layout.panes.length > 1 && index === layout.active) || undefined} data-drop={dropHint?.index === index ? dropHint.side : undefined}
            aria-label={id === LAUNCH ? '새 에이전트' : `에이전트: ${sessions.get(id)?.title ?? '에이전트'}`}
            onPointerDownCapture={() => { if (index >= 0 && index !== layout.active) setLayout(current => ({ ...current, active: index })); }}
            onFocusCapture={() => { if (index >= 0 && index !== layout.active) setLayout(current => ({ ...current, active: index })); }}>
            {!inProject && !compact && paneHead(id, index)}
            {paneBody(id, index)}
            {!compact && visible && renderTerminal(id)}
          </section>
          {!single && index >= 0 && index < layout.panes.length - 1 && <div className="workbench-pane-border" role="separator" aria-orientation="vertical"
            aria-label="패널 너비" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((layout.sizes[index] ?? 0) * 100)} tabIndex={0}
            onPointerDown={event => startResize(index, event)}
            onKeyDown={event => {
              const step = event.key === 'ArrowLeft' ? -0.05 : event.key === 'ArrowRight' ? 0.05 : 0;
              if (!step) return;
              event.preventDefault();
              setLayout(current => resize(current, index, step));
            }}/>}
          </Fragment>;
        })}
      </div>}
      {compactTerminal && !roster && displayedId !== null && renderTerminal(displayedId)}
    </div>
    {sheet}
  </div>;
}

/** What the rail's 확인 필요 offers: the agent row, and whether it waits or failed. */
type ReviewItem = { row: ProjectAgent; state: 'waiting' | 'failed' };

/** What a waiting or failed agent needs looked at: the question it asks, or its own title once it failed. */
function reviewSubject(item: ReviewItem, sessions: ReadonlyMap<string, Session>) {
  const session = sessions.get(item.row.sessionId);
  return (item.state === 'waiting' ? session?.pendingDialog?.title : undefined) || session?.title || '에이전트';
}

/** Where the subject works and, for a Ghost's agent, who started it, e.g. “연구 · 비행 기록”. */
function reviewContext(item: ReviewItem, ghosts: ReadonlyMap<string, { id: string; name: string }>, scopes: readonly Scope[]) {
  const ghost = item.row.ghostId ? ghosts.get(item.row.ghostId) : undefined;
  const project = scopes.find(scope => scope.id === item.row.scopeId)?.name ?? uiTerms.noProject;
  return ghost ? `${ghost.name} · ${project}` : project;
}

/**
 * The rail's 확인 필요. One waiting or failed agent shows its subject — the question it asks, or its own title
 * once it fails — with its state and project, and opens at a press. Several offer their subjects to pick from,
 * across projects; picking only focuses the agent through the workbench's own route, never answering or retrying.
 */
function WorkbenchReview({ items, sessions, ghosts, scopes, busy, onOpen }: {
  items: readonly ReviewItem[]; sessions: ReadonlyMap<string, Session>;
  ghosts: ReadonlyMap<string, { id: string; name: string }>; scopes: readonly Scope[];
  busy: boolean; onOpen(target: ProjectAgent): void;
}) {
  const [open, setOpen] = useState(false);
  // A subject that settles on its own leaves one behind, which a direct press serves better than an open list.
  useEffect(() => { if (open && items.length < 2) setOpen(false); }, [open, items.length]);
  // While the list is open it stays a list, so a settling subject closes it rather than swapping the control.
  const single = items.length === 1 && !open ? items[0] : undefined;
  if (single) {
    const subject = reviewSubject(single, sessions);
    const context = reviewContext(single, ghosts, scopes);
    const name = `확인 필요 · ${subject} · ${agentStateLabel(single.state)} · ${context}`;
    return <button type="button" className="workbench-review" disabled={busy} aria-label={name} title={name}
      onClick={() => onOpen(single.row)}>
      <StateGlyph state="attention" accessibleLabel=""/>
      <span className="workbench-review__body">
        <span className="workbench-review__subject">{subject}</span>
        <span className="workbench-review__meta"><StateWord state={single.state}/><span className="workbench-review__context">{context}</span></span>
      </span>
    </button>;
  }
  if (!items.length) return null;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button type="button" className="workbench-review" disabled={busy}
      aria-label={`확인 필요 ${items.length}`} title={`확인 필요 ${items.length}`}>
      <StateGlyph state="attention" accessibleLabel=""/>
      <span className="workbench-review__label">확인 필요</span>{' '}<span className="workbench-review__count">{items.length}</span>
    </button></PopoverTrigger>
    <PopoverContent className="workbench-review-menu" align="start" aria-label="확인 필요 목록">
      {items.map(item => {
        const subject = reviewSubject(item, sessions);
        const context = reviewContext(item, ghosts, scopes);
        const name = `${subject} · ${agentStateLabel(item.state)} · ${context}`;
        return <button key={item.row.sessionId} type="button" className="workbench-review-item" aria-label={name} title={name}
          onClick={() => { setOpen(false); onOpen(item.row); }}>
          <AgentState state={item.state} withCopy/>
          <span className="workbench-review-item__body">
            <span className="workbench-review-item__subject">{subject}</span>
            <span className="workbench-review-item__meta"><StateWord state={item.state}/><span className="workbench-review-item__context">{context}</span></span>
          </span>
        </button>;
      })}
    </PopoverContent>
  </Popover>;
}
