import { useEffect, useRef, useState } from 'react';
import type { CodingSession, State, WorkbenchState } from '@ghost/contract';
import { useHost } from '../host/context';
import { NavigationGroup, NavigationItem } from '../ui';
import { isMac, shortcut } from '../ui/keys';
import { AgentState, agentStateLabel } from '../features/WorkbenchPane';
import { subscribeSessionList } from '../features/sessionList';
import { STALE_MS } from '../features/workbenchFold';
import { sessionProject } from '../features/workbenchProjects';
import { workbenchSessionPath } from '../features/workbenchRoute';
import { applyWorkbench, readWorkbench, useWorkbench } from '../features/workbenchStore';
import { useNow } from '../features/time';

export function liveSessions(rows: CodingSession[], agents: WorkbenchState['agents'], current: string | null, now: number) {
  const listed = new Set(agents.map(agent => agent.sessionId));
  // Turn updates and focusing a row must not renumber the shortcuts.
  return rows.filter(row => row.state === 'working' || row.state === 'waiting' ||
    (row.state === 'idle' && (row.id === current || (listed.has(row.id) && now - row.updatedAt <= STALE_MS))))
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

export function ActiveSessions({ state, current, navigate, disabled }: {
  state: State; current: string | null;
  navigate(path: string): void; disabled: boolean;
}) {
  const { client } = useHost();
  const bench = useWorkbench();
  const [rows, setRows] = useState<CodingSession[]>([]);
  const now = useNow();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let nextRead = 0;
    let reading = false;
    const refresh = async () => {
      if (reading || Date.now() < nextRead) return;
      reading = true;
      try {
        const snapshot = await client.workbench(controller.signal);
        if (!controller.signal.aborted && snapshot.version > (readWorkbench()?.version ?? -1)) applyWorkbench(snapshot);
      } catch { /* The live list still knows running sessions. */ }
      finally { reading = false; nextRead = Date.now() + 10_000; }
    };
    void refresh();
    const unsubscribe = subscribeSessionList(client, {
      start: () => sessions => { setRows(sessions); void refresh(); },
      error: () => setRows([]),
    });
    return () => { controller.abort(); unsubscribe(); };
  }, [client]);

  const agents = bench?.agents ?? [];
  const sessions = liveSessions(rows, agents, current, now);
  const index = sessions.findIndex(session => session.id === current);
  const projects = new Map(agents.map(agent => [agent.sessionId, agent.scopeId]));
  const works = new Map(state.works.map(work => [work.id, work]));
  const projectFor = (session: CodingSession) => projects.has(session.id) ? projects.get(session.id)! : sessionProject(session, works, state.scopes);
  const open = (session: CodingSession) => {
    if (session.id !== current) navigate(workbenchSessionPath(projectFor(session), session.id));
  };
  useEffect(() => {
    if (index >= 0) list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, index]);
  useEffect(() => {
    if (disabled || !sessions.length) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if (event.target instanceof Element && event.target.closest('.xterm, .cm-editor, [contenteditable="true"], input, select')) return;
      const primary = (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.altKey;
      const alternate = event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey;
      if (!primary && !alternate) return;
      const digit = /^Digit([1-9])$/.exec(event.code);
      const direction = event.code === 'BracketLeft' ? -1 : event.code === 'BracketRight' ? 1 : 0;
      const target = digit && !event.shiftKey ? Number(digit[1]) - 1 : direction && (alternate || event.shiftKey)
        ? ((index < 0 && direction < 0 ? 0 : index) + direction + sessions.length) % sessions.length : -1;
      const session = sessions[target];
      if (!session) return;
      event.preventDefault();
      open(session);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!sessions.length) return null;
  return <NavigationGroup label="활성 세션" role="group" aria-label="활성 세션" className="sidebar-sessions">
    <div ref={list}>{sessions.map((session, i) => {
      const title = session.title || '코딩 세션';
      const project = state.scopes.find(scope => scope.id === projectFor(session))?.name ?? '프로젝트 없음';
      const number = i < 9 ? shortcut(String(i + 1)) : null;
      return <NavigationItem key={session.id} className="sidebar-session" current={session.id === current}
        title={`${title} · ${project} · ${agentStateLabel(session.state)}${number ? ` · ${number}` : ''}`}
        aria-keyshortcuts={number ? `${isMac ? 'Meta' : 'Control'}+${i + 1} Control+Alt+${i + 1}` : undefined}
        onClick={() => open(session)}>
        <span className="sidebar-row-icon"><AgentState state={session.state}/></span>
        <span className="sidebar-row-label truncate" dir="auto">{title}</span>
        {number && <kbd aria-hidden="true">{number}</kbd>}
      </NavigationItem>;
    })}</div>
  </NavigationGroup>;
}
