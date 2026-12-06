import { useCallback, useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, ChartColumn, CircleAlert, Clock3, Gauge, History, Import, KeyRound, Layers, ListChecks, Mic, MonitorSmartphone, PlugZap, RefreshCw, Repeat2, Smartphone, Bot, Users, Wifi, Workflow, Wrench } from 'lucide-react';
import { DutySwitch } from './components/DutySwitch';
import { DutySettings } from './features/DutySettings';
import { Banner, Button, EmptyState, ScrollRails, SkeletonChat, SkeletonRows, type CommandItem } from './ui';
import { AppFrame } from './components/AppFrame';
import { TitleNav } from './components/TitleNav';
import { crumbsFor } from './features/crumbs';
import { useHistoryNav } from './features/historyNav';
import { ActivityIsland, glyphLabel, workGlyph } from './components/agent';
import { PortraitAppearances } from './components/DotAvatar';
import { Settings, type SettingsSection } from './pets/Settings';
import { AvatarProvider } from './pets/AvatarProvider';
import { usePreferences } from './pets/preferences';
import type { Notification } from '@ghost/contract';
import { HostError } from './host/client';
import { HostProvider, useHost } from './host/context';
import { useHostState } from './host/store';
import { liveWorks, pendingDecisions, visibleGhosts } from './features/ghostState';
import { waitingDecisions } from './components/WaitingLine';
import { decisionHeading } from './features/decisionText';
import { isMac } from './ui/keys';
import { hostStatus } from './features/hostStatus';
import { GhostChat } from './features/GhostChat';
import { CallProvider } from './features/call/CallProvider';
import { VoiceSettings } from './features/call/VoiceSettings';
import { Conversations } from './features/Conversations';
import { WorkView } from './features/WorkViews';
import { Goals } from './features/goals/Goals';
import { WorkDetail } from './features/WorkDetail';
import { InboxView } from './features/Inbox';
import { HomeView } from './features/Home';
import { HostView } from './features/HostView';
import { PiConfigSettings } from './features/PiConfig';
import { Workbench } from './features/Workbench';
import { Orchestration } from './features/Orchestration';
import { workbenchPath, workbenchScope } from './features/workbenchRoute';
import type { Attention } from './features/WorkbenchAttention';
import { GhostSettings } from './features/GhostSettings';
import { GhostCatalog, GhostInstall, GhostMake } from './features/GhostStore';
import { ghostAddPath } from './features/ghostRoutes';
import { MobilePairing } from './features/MobilePairing';
import { VaultView } from './features/VaultView';
import { MailView } from './features/mail/MailView';
import { Schedules } from './features/Schedules';
import { Activities } from './features/Activities';
import { Connections } from './features/Connections';
import { ScopesView } from './features/ScopesView';
import { readWorkspaceWindow, returnWorkspaceWindow, watchWorkspaceWindow } from './features/projectWorkspaceWindows';
import { UpdatePrompt } from './features/UpdatePrompt';
import { UpdateSettings } from './features/UpdateSettings';
import { useUpdate } from './features/update/useUpdate';
import { routeLabels, uiTerms } from './uiText';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { installWindowDrag } from './host/windowDrag';
import { initializeDesktopCompanion, isDesktopShell } from './host/desktop';
import DesktopAvatarSettings from './features/DesktopAvatarSettings';
import { onShellEvent, ready, shell, shellCall, type ShellEvent } from './host/shell';
import { useVisibleViewport } from './host/viewport';
import { notificationRoute } from './features/notificationRoute';
import { useCompact } from './ui/adaptive';
import { SlotSettings } from './features/SlotSettings';
import { LimitSettings } from './features/LimitSettings';
import { McpSettings } from './features/McpSettings';
import { PolicySettings } from './features/PolicySettings';
import { ConfigHistory } from './features/ConfigHistory';
import { ScopeMetrics } from './features/ScopeMetrics';
import './ui/mobile.css';

// Tauri 웹뷰는 모든 내비게이션에 __TAURI_INTERNALS__를 주입한다. 데스크톱 창에서만 끌 수 있는 타이틀바를 그린다.
const desktopShell = isDesktopShell();
const desktopMac = desktopShell && /Mac/.test(navigator.platform);
const workspaceWindow = readWorkspaceWindow();
if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-desktop-shell', desktopShell);
if (desktopShell) {
  const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> } }).__TAURI_INTERNALS__;
  installWindowDrag(command => tauri.invoke(command));
}

const currentRoute = () => location.hash.replace(/^#/, '').replace(/^\/dots\//, '/ghosts/') || '/';

export function App() {
  return <HostProvider><Shell/><ScrollRails/></HostProvider>;
}

function Shell() {
  const { store, client } = useHost();
  const update = useUpdate(client);
  const { state, connection, offlineSince } = useHostState(store);
  const { preferences, resolvedTheme, updatePreferences, storageError } = usePreferences();
  const ghosts = state?.ghosts ?? [];
  const defaultGhost = ghosts.find(ghost => ghost.isDefault);
  const mainChatPath = defaultGhost ? `/ghosts/${encodeURIComponent(defaultGhost.id)}` : null;
  useVisibleViewport();
  const compact = useCompact();
  const [route, setRoute] = useState(currentRoute);
  const [homeDraft, setHomeDraft] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [projectSignals, setProjectSignals] = useState<ReadonlyMap<string | null, Attention | undefined>>();
  const [desktopError, setDesktopError] = useState('');
  const [windowError, setWindowError] = useState('');
  useEffect(() => {
    if (workspaceWindow) return watchWorkspaceWindow(workspaceWindow, setWindowError);
  }, []);
  // The shell owns whether the desktop Ghost is shown; mirror it into the shared preference once.
  useEffect(() => {
    if (desktopShell && !workspaceWindow) void initializeDesktopCompanion().catch(reason => setDesktopError(reason instanceof Error ? reason.message : '데스크톱 아바타를 준비하지 못했습니다.'));
  }, []);
  // The main region owns scrolling; a new destination starts at its top.
  const resetScroll = () => { document.getElementById('main-content')?.scrollTo(0, 0); };
  useEffect(() => {
    const change = () => setRoute(currentRoute());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const historyNav = useHistoryNav();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); location.hash = '/settings'; }
      // ⌘K/Ctrl+K belongs to the command palette, which binds it itself.
      // ⌘[ / ⌘] (Ctrl elsewhere) walk history, except where text editing owns them (indent in the document editor).
      // An open modal owns the page under it: walking history there would unmount what the dialog belongs to.
      const editing = (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"], .cm-editor'))
        || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]');
      if ((e.metaKey || e.ctrlKey) && !editing && (e.key === '[' || e.key === ']')) { e.preventDefault(); if (e.key === '[') history.back(); else history.forward(); }
      // Windows and Linux owners expect Alt+←/→ for back and forward; on macOS Option+arrow moves by word.
      if (!isMac && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !editing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); if (e.key === 'ArrowLeft') history.back(); else history.forward(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // A ?new=1 creator, once closed or done, drops the flag in place: Back must not land on it and reopen the form.
  const clearCreateRequest = () => {
    const next = currentRoute().replace(/([?&])new=1(&|$)/, (_, lead: string, tail: string) => tail ? lead : '').replace(/[?&]$/, '');
    history.replaceState(history.state, '', `#${next}`);
    setRoute(next);
  };
  const navigate = (path: string, options?: { replace?: boolean }) => {
    const next = compact && path === '/workspace' ? '/conversations'
      : !compact && path === '/conversations' ? mainChatPath ?? path : path;
    const from = currentRoute();
    resetScroll();
    if (from !== next) {
      if (options?.replace) history.replaceState(history.state, '', `#${next}`);
      else historyNav.push(`#${next}`);
    }
    setRoute(next);
  };
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const shellEvents = useRef<(event: ShellEvent) => void>(() => {});
  useEffect(() => {
    if (!shell) return;
    let pending: { id: string; lookup: 'new' | 'loading' | 'failed' } | null = null;
    let request: AbortController | undefined;
    let wasLive = false;
    const open = (item: Notification) => {
      const current = store.get().state;
      if (!current) return;
      pending = null;
      request?.abort();
      if (!item.readAt) void client.send({ type: 'notification.read', notificationIds: [item.id] }).catch(() => {});
      const destination = notificationRoute(item, current);
      if (destination) navigateRef.current(destination);
    };
    const drain = () => {
      const { state: current, connection } = store.get();
      const live = connection === 'live';
      const reconnected = live && !wasLive;
      wasLive = live;
      if (!pending || !current || !live) return;
      const tap = pending;
      const item = current.notifications.find(entry => entry.id === tap.id);
      if (item) { open(item); return; }
      if (tap.lookup !== 'new' && !(tap.lookup === 'failed' && reconnected)) return;
      tap.lookup = 'loading';
      request = new AbortController();
      // Read notices can be absent from the bounded snapshot even though iOS still shows them.
      void client.notification(tap.id, request.signal).then(item => {
        if (pending === tap) open(item);
      }).catch(error => {
        if (pending !== tap) return;
        if (error instanceof HostError && error.code === 'not_found') pending = null;
        else tap.lookup = 'failed';
      });
    };
    shellEvents.current = (event: ShellEvent) => {
      if (event.type === 'resume') {
        if (pending?.lookup === 'failed') pending.lookup = 'new';
        store.resume();
      } else {
        request?.abort();
        pending = { id: event.notificationId, lookup: 'new' };
      }
      drain();
    };
    const unsubscribe = onShellEvent(event => shellEvents.current(event));
    const unsubscribeStore = store.subscribe(drain);
    return () => { pending = null; request?.abort(); unsubscribe(); unsubscribeStore(); };
  }, [store, client]);
  // The shell lifts its loading view on `ready`: send it after the first frame that draws real
  // content (the cached or fresh snapshot) or the failure to get any. The timer covers a
  // webview that holds animation frames while the shell still hides it.
  const drawn = Boolean(state) || connection === 'offline';
  const readySent = useRef(false);
  useEffect(() => {
    if (!shell || !drawn || readySent.current) return;
    const send = () => {
      if (readySent.current) return;
      readySent.current = true;
      void ready(event => shellEvents.current(event)).catch(reason => console.error('Ghost 셸을 준비하지 못했습니다.', reason));
    };
    const frame = requestAnimationFrame(send);
    const timer = setTimeout(send, 100);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [drawn]);
  useEffect(() => {
    if (shell) void shellCall({ type: 'theme', scheme: resolvedTheme }).catch(() => {});
  }, [resolvedTheme]);
  const [path, query = ''] = route.split('?');
  const params = new URLSearchParams(query);
  const section = path.split('/')[1]?.split('?')[0] || 'home';
  const orchestrationOpen = path === '/settings/orchestration';
  useEffect(() => {
    if (section !== 'workspace' || currentRoute() !== route || (!compact && !state)) return;
    const next = compact ? `/conversations${query ? `?${query}` : ''}` : mainChatPath ?? '/';
    history.replaceState(history.state, '', `#${next}`);
    setRoute(next);
    document.getElementById('main-content')?.scrollTo(0, 0);
  }, [compact, mainChatPath, query, route, section, state]);

  // Desktop opens the main Ghost from the legacy conversation index; Home itself stays put.
  useEffect(() => {
    if (compact || section !== 'conversations' || !mainChatPath || currentRoute() !== route) return;
    history.replaceState(history.state, '', `#${mainChatPath}`);
    setRoute(mainChatPath);
  }, [compact, mainChatPath, route, section]);

  const attentionCount = state ? pendingDecisions(state).length : 0;
  const status = hostStatus(connection, Boolean(state), offlineSince, Date.now());

  // Ghost pages: the ghost on screen and the conversation on screen.
  const ghostSegment = section === 'ghosts' ? path.split('/')[2] : null;
  // /ghosts/add is the package catalog (and /ghosts/add/<package> one package); /ghosts/new makes a Ghost by hand.
  const ghostCatalog = ghostSegment === 'add', ghostMaking = ghostSegment === 'new';
  const openGhost = ghostSegment && !ghostCatalog && !ghostMaking ? ghosts.find(ghost => encodeURIComponent(ghost.id) === ghostSegment) ?? null : null;
  const routeConversationId = params.get('conversation');
  const directConversationId = routeConversationId ?? openGhost?.directConversationId ?? null;
  const directConversation = state?.conversations.find(conversation => conversation.id === directConversationId
    && conversation.kind === 'direct' && conversation.ghostId === openGhost?.id
    && (routeConversationId !== null || conversation.scopeId == null));
  const switchGhost = (id: string) => navigate(`/ghosts/${encodeURIComponent(id)}`);

  const selectedScope = section === 'scopes' && path.split('/')[2] ? decodeURIComponent(path.split('/')[2]!) : undefined;
  const codingScopeId = section === 'coding' ? workbenchScope(path.split('/')[2]) : undefined;
  const codingOpen = section === 'coding' && path.split('/').length <= 3
    && (codingScopeId == null || Boolean(state?.scopes.some(scope => scope.id === codingScopeId)));
  const legacyAgentIndex = codingOpen && !params.has('session') && !params.has('launch') && codingScopeId !== null
    ? codingScopeId ? `/scopes/${encodeURIComponent(codingScopeId)}` : workbenchPath(null) : null;
  useEffect(() => {
    if (legacyAgentIndex && currentRoute() === route) navigateRef.current(legacyAgentIndex, { replace: true });
  }, [legacyAgentIndex, route]);
  const codingBack = codingScopeId ? `/scopes/${encodeURIComponent(codingScopeId)}?view=work` : workbenchPath(null);
  const embeddedSessionId = codingOpen ? params.get('session') : null;
  const codingDetail = embeddedSessionId !== null || (codingOpen && params.has('launch'));
  const codingProjectId = codingOpen ? codingScopeId ?? undefined : undefined;
  const projectScopeId = selectedScope ?? codingProjectId;
  const workbench = codingOpen && !legacyAgentIndex && state ? <Workbench scopes={state.scopes} works={state.works} ghosts={state.ghosts} compact={compact}
    scopeId={codingScopeId} onProjectSignals={setProjectSignals} detail={codingDetail} sessionId={embeddedSessionId} navigate={navigate}
    inProject={codingProjectId !== undefined}/> : null;
  const agentCrumbs = codingProjectId && state
    ? [{ label: routeLabels.scopes, path: '/scopes' },
      { label: state.scopes.find(scope => scope.id === codingProjectId)!.name, path: compact ? null : codingBack },
      ...(compact ? [] : [{ label: '에이전트', path: null }])]
    : null;
  const projectOpen = section === 'scopes' && selectedScope !== undefined && !params.has('new') && Boolean(state?.scopes.some(scope => scope.id === selectedScope));
  const ownsGeometry = section === 'home' || section === 'settings' || (section === 'ghosts' && !ghostCatalog && !ghostMaking) || section === 'mail' || section === 'coding' || projectOpen;

  const go = (target: string) => () => navigate(target);
  const ghostName = (id: string) => ghosts.find(ghost => ghost.id === id)?.name ?? 'Ghost';
  // Pending decisions and live Work are already in the snapshot; completed Work is searched on demand.
  const decisionItems: CommandItem[] = state ? waitingDecisions(state).map(decision => ({
    id: `decision:${decision.id}`, label: decisionHeading(decision, state), group: uiTerms.inbox,
    description: ghostName(decision.ghostId), keywords: [ghostName(decision.ghostId)],
    onSelect: go(`/inbox?decision=${encodeURIComponent(decision.id)}`),
  })) : [];
  const waitingWorks = new Set(state ? pendingDecisions(state).map(decision => decision.workId).filter(Boolean) : []);
  const workItems: CommandItem[] = state ? liveWorks(state).map(work => ({
    id: `work:${work.id}`, label: work.title, group: uiTerms.work,
    description: `${ghostName(work.ghostId)} · ${glyphLabel[workGlyph(work.state, waitingWorks.has(work.id))]}`, keywords: [ghostName(work.ghostId)],
    onSelect: go(`/work/${encodeURIComponent(work.id)}`),
  })) : [];
  const searchCompletedWork = useCallback(async (query: string, signal: AbortSignal): Promise<CommandItem[]> =>
    (await client.searchCompletedWorks(query, signal)).map(work => ({
      id: `work:${work.id}`, label: work.title, group: '끝난 일',
      onSelect: () => navigateRef.current(`/work/${encodeURIComponent(work.id)}`),
    })), [client]);
  const commandItems: CommandItem[] = state ? [
    { id: 'new-work', label: '일 맡기기', group: '실행', onSelect: go('/work?new=1') },
    { id: 'new-ghost', label: 'Ghost 추가', group: '실행', onSelect: go(ghostAddPath) },
    { id: 'home', label: routeLabels.home, group: '이동', onSelect: go('/') },
    { id: 'inbox', label: uiTerms.inbox, group: '이동', onSelect: go('/inbox') },
    { id: 'work', label: uiTerms.work, group: '이동', onSelect: go('/work') },
    { id: 'mail', label: '메일', group: '이동', onSelect: go('/mail') },
    { id: 'goals', label: uiTerms.goals, group: '이동', onSelect: go('/goals') },
    { id: 'scopes', label: routeLabels.scopes, group: '이동', onSelect: go('/scopes') },
    ...visibleGhosts(ghosts).map(ghost => ({ id: `ghost:${ghost.id}`, label: ghost.name, description: ghost.isDefault ? '메인 Ghost' : undefined, group: 'Ghost', onSelect: () => switchGhost(ghost.id) })),
    ...state.scopes.map(space => ({ id: `space:${space.id}`, label: space.name, group: '프로젝트', onSelect: () => navigate(`/scopes/${space.id}`) })),
    ...decisionItems,
    ...workItems,
    { id: 'team', label: uiTerms.ghostSettings, group: '설정', onSelect: go('/settings?tab=team') },
    { id: 'duty', label: '근무 시간', group: '설정', onSelect: go('/settings?tab=duty') },
    { id: 'vault', label: '금고', group: '설정', onSelect: go('/settings?tab=vault') },
    { id: 'devices', label: '기기', group: '설정', onSelect: go('/settings?tab=devices') },
    { id: 'schedules', label: uiTerms.schedules, group: '설정', onSelect: go('/settings?tab=schedules') },
    { id: 'activities', label: uiTerms.activities, group: '설정', onSelect: go('/settings?tab=activities') },
    { id: 'connections', label: uiTerms.connections, group: '설정', onSelect: go('/settings?tab=connections') },
    { id: 'voice', label: '음성', group: '설정', onSelect: go('/settings?tab=voice') },
    ...[{ id: 'rules', label: uiTerms.rules }, { id: 'history', label: uiTerms.configHistory }, { id: 'limits', label: uiTerms.limits }, { id: 'metrics', label: uiTerms.metrics }, { id: 'slots', label: uiTerms.modelCombos }, { id: 'mcp', label: uiTerms.mcp }].map(item => ({ ...item, group: uiTerms.advanced, onSelect: go(`/settings?tab=${item.id}`) })),
    { id: 'host', label: uiTerms.connectionStatus, group: '설정', onSelect: go('/settings?tab=host') },
    { id: 'update', label: '업데이트', group: '설정', onSelect: go('/settings?tab=update') },
    { id: 'orchestration', label: uiTerms.orchestration, group: uiTerms.settings, onSelect: go('/settings/orchestration') },
    { id: 'import-harness', label: uiTerms.importHarness, group: uiTerms.settings, onSelect: go('/settings/orchestration?import=1') },
    { id: 'settings', label: uiTerms.settings, group: '설정', onSelect: go('/settings') },
  ] : [];

  // The Ghost's look is the one source of portrait color and variation; the pets draw from it through DotAvatar.
  const portraits = Object.fromEntries(ghosts.map(ghost => [ghost.id, { body: ghost.look.body, shape: ghost.look.shape, face: ghost.look.face, mark: ghost.look.mark }]));

  const settingsSections: SettingsSection[] = [
    { id: 'team', label: 'Ghost', icon: Users, content: <GhostSettings onChat={switchGhost}
      onSelect={id => navigate(`/settings?tab=team&ghost=${encodeURIComponent(id)}`)}
      selectedGhostId={params.get('ghost') ?? undefined}/> },
    { id: 'duty', label: '근무 시간', icon: BriefcaseBusiness, content: <DutySettings/> },
    { id: 'vault', label: '금고', icon: KeyRound, content: <VaultView/> },
    { id: 'devices', label: '기기', icon: Smartphone, content: <MobilePairing/> },
    { id: 'schedules', label: uiTerms.schedules, icon: Clock3, content: <Schedules/> },
    { id: 'activities', label: uiTerms.activities, icon: Repeat2, content: <Activities navigate={navigate}/> },
    { id: 'connections', label: uiTerms.connections, icon: PlugZap, content: <Connections navigate={navigate} connect={params.get('connect') === 'mail' ? 'mail' : undefined}/> },
    { id: 'slots', label: uiTerms.modelCombos, icon: Layers, content: <SlotSettings/> },
    { id: 'limits', label: uiTerms.limits, icon: Gauge, content: <LimitSettings/> },
    { id: 'mcp', label: uiTerms.mcp, icon: Wrench, content: <McpSettings/> },
    { id: 'rules', label: uiTerms.rules, icon: ListChecks, content: <PolicySettings/> },
    { id: 'history', label: uiTerms.configHistory, icon: History, content: <ConfigHistory/> },
    { id: 'metrics', label: uiTerms.metrics, icon: ChartColumn, content: <ScopeMetrics/> },
    { id: 'host', label: uiTerms.connectionStatus, icon: Wifi, content: <HostView/> },
    { id: 'coding', label: '코딩', icon: Bot, content: <PiConfigSettings/> },
    { id: 'orchestration', label: uiTerms.orchestration, icon: Workflow, path: '/settings/orchestration' },
    { id: 'import-harness', label: uiTerms.importHarness, icon: Import, path: '/settings/orchestration?import=1' },
    { id: 'voice', label: '음성', icon: Mic, content: <VoiceSettings/> },
    { id: 'update', label: '업데이트', icon: RefreshCw, content: <UpdateSettings monitor={update}/> },
    ...(desktopShell ? [{ id: 'desktop', label: '데스크톱 아바타', icon: MonitorSmartphone, content: <>
      {desktopError && <Banner variant="warning" className="mb-4">{desktopError}</Banner>}
      <DesktopAvatarSettings/>
    </> }] : []),
  ];

  const ghostNotFound = <EmptyState icon={<CircleAlert/>} title="이 Ghost를 찾을 수 없습니다" action={<Button variant="outline" onClick={() => navigate(mainChatPath ?? '/')}>{mainChatPath ? '메인 대화로' : '홈으로'}</Button>}/>;
  const knownSections: Record<string, true> = { home: true, conversations: true, ghosts: true, scopes: true, inbox: true, work: true, mail: true, goals: true, coding: true, settings: true, workspace: true };

  const runtimeDown = Boolean(state && !state.runtime.ready);
  const openingChat = (section === 'conversations' && !compact) || (section === 'ghosts' && !ghostCatalog && !ghostMaking);
  const loadingView = state || status.state === 'offline' ? null : openingChat
    ? <SkeletonChat label="대화를 불러오는 중" className="mx-auto max-w-3xl px-6"/>
    : <SkeletonRows label="작업실을 불러오는 중" className="p-6"/>;
  const sidebar = <WorkspaceSidebar state={state} section={codingProjectId ? 'scopes' : section} openGhostId={openGhost?.id ?? null}
    selectedScope={params.has('new') ? undefined : projectScopeId ?? (codingOpen ? codingScopeId : undefined)}
    projectSignals={codingOpen ? projectSignals : undefined} attentionCount={attentionCount}
    status={status} navigate={navigate} openGhost={switchGhost}/>;

  return <div className="ghost-root">
    <PortraitAppearances.Provider value={portraits}>
      <AvatarProvider animate={preferences.animate}>
        <CallProvider ghosts={ghosts} engine={state?.settings.voice?.engine} connection={connection}>{callTray =>
        <AppFrame desktop={desktopShell} macOSInset={desktopMac ? 80 : 0}
          section={section} attentionCount={attentionCount} navigate={navigate}
          detached={Boolean(workspaceWindow)}
          hideDock={Boolean(workspaceWindow) || orchestrationOpen || codingDetail || section === 'ghosts' || (section === 'work' && Boolean(path.split('/')[2])) || (section === 'settings' && params.has('tab'))}
          location={workspaceWindow && (section !== 'scopes' || selectedScope !== workspaceWindow.scopeId || params.has('view'))
            ? <Button variant="ghost" size="sm" onClick={() => {
              void returnWorkspaceWindow(workspaceWindow.scopeId, workspaceWindow.tabId).catch(reason => setWindowError(String(reason)));
            }}>원래 창으로 합치기</Button>
            : <TitleNav crumbs={agentCrumbs ?? crumbsFor(route, state)} canBack={historyNav.canBack} canForward={historyNav.canForward}
            compactBack={orchestrationOpen ? '/settings'
              : section === 'settings' && params.has('tab') ? (params.get('tab') === 'team' && params.has('ghost') ? '/settings?tab=team' : '/settings')
              : section === 'ghosts' ? crumbsFor(route, state).at(-2)?.path ?? '/conversations'
              : section === 'work' ? (path.split('/')[2] ? '/work' : '/conversations')
              : section === 'goals' || section === 'mail' ? '/conversations'
              : codingDetail ? codingBack
              : section === 'scopes' && selectedScope ? '/conversations' : undefined}
            onBack={historyNav.back} onForward={historyNav.forward} navigate={navigate}/>}
          island={state && <ActivityIsland state={state} navigate={navigate} countDecisions={!projectScopeId}/>}
          duty={state && <DutySwitch state={state}/>}
          callTray={callTray} sidebar={compact ? null : sidebar} fill={ownsGeometry} commands={commandItems}
          searchCommands={searchCompletedWork} paletteOpen={paletteOpen} onPaletteOpenChange={setPaletteOpen}>
          {windowError && <Banner variant="warning" className="shrink-0">{windowError}</Banner>}
          {/* Connection banners stay in view while the sheet scrolls (`.connection-banner`). */}
          {!(section === 'settings' && params.get('tab') === 'host' && state) && (status.state === 'offline' || (compact && status.state === 'reconnecting' && !status.quiet)) && <div className="connection-banner">
            {status.state === 'offline' ? <Banner variant="danger" action={<Button variant="outline" onClick={() => store.refresh()}>다시 연결</Button>}>
              {state ? '호스트와 연결이 끊겼습니다.' : '호스트에 연결할 수 없습니다.'}
            </Banner>
              /* iPhone has no sidebar badge: the banner slot carries 재연결 중… once the silent window ends. */
              : <Banner variant="warning">{status.label}</Banner>}
          </div>}
          <UpdatePrompt monitor={update} navigate={navigate}/>
          {runtimeDown && state && section !== 'home' && section !== 'coding' && !(section === 'settings' && (params.get('tab') === 'models' || params.get('tab') === 'host')) && <Banner variant="warning" className="mb-4" action={<Button variant="outline" onClick={() => navigate('/settings?tab=models')}>모델 설정</Button>}>{`Ghost가 지금 대화를 실행할 수 없습니다. ${state.runtime.detail}`}</Banner>}
          {!state ? loadingView : <>
            {section === 'home' && <HomeView state={state} main={defaultGhost} mainChatPath={mainChatPath} draft={homeDraft} onDraftChange={setHomeDraft} navigate={navigate}/>}
            {section === 'conversations' && (compact || !mainChatPath) && <Conversations state={state} navigate={navigate} openGhost={switchGhost}/>}
            {section === 'inbox' && <InboxView state={state} navigate={navigate} focusDecisionId={params.get('decision')} focusNews={params.get('news') === '1'}/>}
            {section === 'mail' && <MailView navigate={navigate}/>}
            {orchestrationOpen && <Orchestration importRequested={params.get('import') === '1'} onImportOpened={() => navigate('/settings/orchestration', { replace: true })}/>}
            {!codingProjectId && workbench}
            {section === 'goals' && <Goals state={state} navigate={navigate}/>}
            {section === 'work' && (path.split('/')[2]
              ? <WorkDetail state={state} workId={decodeURIComponent(path.split('/')[2])} navigate={navigate}/>
              : <WorkView state={state} navigate={navigate} filterGhostId={params.get('ghost')} createRequested={params.get('new') === '1'} onCreateClosed={clearCreateRequest}/>)}
            {section === 'ghosts' && (ghostCatalog
              ? (path.split('/')[3] ? <GhostInstall key={path} state={state} name={decodeURIComponent(path.split('/')[3]!)} navigate={navigate}/> : <GhostCatalog state={state} navigate={navigate}/>)
              : ghostMaking ? <GhostMake navigate={navigate}/>
              : openGhost && (directConversation || (routeConversationId === null && openGhost.state !== 'retired' && openGhost.deletedAt === null))
              ? <GhostChat key={`${openGhost.id}:${directConversation?.id ?? 'empty'}`} ghost={openGhost} state={state}
                conversationId={directConversation?.id ?? null} threadId={params.get('thread')} navigate={navigate} initialScopeIds={params.getAll('scope').slice(0, 8)}/>
              : openGhost && routeConversationId !== null
              ? <EmptyState icon={<CircleAlert/>} title="이 Ghost의 대화를 찾을 수 없습니다"
                action={<Button variant="outline" onClick={() => switchGhost(openGhost.id)}>기본 대화</Button>}/>
              : ghostNotFound)}
            {(section === 'scopes' || codingProjectId && !legacyAgentIndex) && <ScopesView key={`${projectScopeId ?? 'empty'}:${params.get('new') ?? ''}`} selectedScope={projectScopeId} navigate={navigate}
              detached={Boolean(workspaceWindow)} windowTabId={workspaceWindow?.scopeId === projectScopeId ? workspaceWindow?.tabId : undefined}
              section={workspaceWindow ? undefined : params.get('view') ?? undefined} onSectionChange={view => navigate(`/scopes/${encodeURIComponent(projectScopeId!)}?view=${view}`)}
              agent={codingProjectId ? workbench : undefined}
              codingByDefault={Boolean(selectedScope && !workspaceWindow && routeConversationId === null && !params.has('newChat') && !params.has('legacyChat'))}
              projectConversation={selectedScope
                ? (id, onOpen) => <Workbench key={id ?? 'new'} scopes={state.scopes} works={state.works} ghosts={state.ghosts} compact={compact}
                    scopeId={selectedScope} onProjectSignals={setProjectSignals} detail sessionId={id} inProject
                    navigate={(target, options) => {
                      const [destination, search] = target.split('?');
                      const session = new URLSearchParams(search).get('session');
                      if (session && destination === `/coding/${encodeURIComponent(selectedScope)}`) onOpen(session);
                      else navigate(target, options);
                    }}/>
                : undefined}
              conversationId={routeConversationId} requestedGhostId={params.get('ghost')} newChatRequested={params.get('newChat') === '1'}
              onConversationChange={id => {
                const base = `/scopes/${encodeURIComponent(projectScopeId!)}`;
                if (currentRoute().split('?')[0] !== base) return;
                navigate(id === null || id.startsWith('coding:') ? `${base}?legacyChat=1` : `${base}?conversation=${encodeURIComponent(id)}`, { replace: params.get('view') === null });
              }}
              onSelectScope={id => navigate(id ? `/scopes/${encodeURIComponent(id)}` : '/scopes')} createRequested={params.get('new') === '1'}
              onCreateClosed={() => {
                const next = path.startsWith('/scopes/') ? path : '/scopes';
                history.replaceState(history.state, '', `#${next}`);
                setRoute(next);
              }}/>}
            {section === 'settings' && !orchestrationOpen && <Settings route={route} navigate={navigate} preferences={preferences} updatePreferences={updatePreferences} storageError={storageError} sections={settingsSections}/>}
            {(!knownSections[section] || (section === 'coding' && !codingOpen)) && <EmptyState icon={<CircleAlert/>} title="이 화면을 찾을 수 없습니다" description="주소가 이동했거나 잘못되었을 수 있습니다."
              action={<Button variant="outline" onClick={() => navigate('/')}>홈으로</Button>}/>}
          </>}
        </AppFrame>
        }</CallProvider>
      </AvatarProvider>
    </PortraitAppearances.Provider>
  </div>;
}
