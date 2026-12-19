import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleAlert, Contrast } from 'lucide-react';
import { DutySwitch } from './components/DutySwitch';
import { DutySettings } from './features/DutySettings';
import { Banner, Button, EmptyState, ScrollRails, SkeletonChat, SkeletonRows, type CommandItem } from './ui';
import { AppFrame } from './components/AppFrame';
import { TitleNav } from './components/TitleNav';
import { DecisionDrafts, useDecisionDrafts } from './features/decisionDrafts';
import { crumbsFor } from './features/crumbs';
import { useHistoryNav } from './features/historyNav';
import { ActivityIsland, glyphLabel, workGlyph } from './components/agent';
import { DotAvatar, PortraitAppearances } from './components/DotAvatar';
import { Settings } from './pets/Settings';
import { SettingsDialog } from './pets/SettingsDialog';
import { useCompactSettings } from './ui/adaptive';
import { connectionStatusPath, ghostSettingsDetail, ghostSettingsPath, legacySettingsDestination, settingsGroups, settingsPages, settingsPath, workMetricsPath } from './pets/settingsNavigation';
import { AvatarProvider } from './pets/AvatarProvider';
import { usePreferences } from './pets/preferences';
import type { Notification } from '@ghost/contract';
import { HostError } from './host/client';
import { HostProvider, useHost } from './host/context';
import { useHostState } from './host/store';
import { currentDecisions, liveWorks, pendingDecisions, toneFor } from './features/ghostState';
import { waitingDecisions } from './components/WaitingLine';
import { decisionHeading } from './features/decisionText';
import { isMac } from './ui/keys';
import { hostStatus } from './features/hostStatus';
import { modelSetup } from './pets/modelSetup';
import { GhostChat } from './features/GhostChat';
import { CallProvider } from './features/call/CallProvider';
import { VoiceSettings } from './features/call/VoiceSettings';
import { Conversations } from './features/Conversations';
import { WorkMetrics, WorkView } from './features/WorkViews';
import { Goals } from './features/goals/Goals';
import { WorkDetail } from './features/WorkDetail';
import { InboxView } from './features/Inbox';
import { HostView } from './features/HostView';
import { PiConfigSettings } from './features/PiConfig';
import { Workbench } from './features/Workbench';
import { workbenchPath, workbenchScope } from './features/workbenchRoute';
import type { Attention } from './features/WorkbenchAttention';
import { GhostSettings } from './features/GhostSettings';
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
import { ActiveSessions } from './components/ActiveSessions';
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

const isSettings = (path: string) => path.split('?')[0] === '/settings';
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
  useVisibleViewport();
  const compact = useCompact();
  const [address, setRoute] = useState(currentRoute);
  const settingsOpen = isSettings(address);
  const compactSettings = useCompactSettings();
  // Hash links remain shareable. Never replace the underlying workspace with a settings page.
  const workspace = useRef('/');
  useLayoutEffect(() => { if (!settingsOpen) workspace.current = address; }, [address, settingsOpen]);
  const route = settingsOpen ? workspace.current : address;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusedSession, setFocusedSession] = useState<string | null>(null);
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
      if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); if (!isSettings(currentRoute())) navigateRef.current('/settings'); }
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
    const next = path === '/workspace' ? '/conversations' : path;
    const from = currentRoute();
    if (!isSettings(next) && next !== workspace.current) resetScroll();
    if (from !== next) {
      if (options?.replace || isSettings(from)) history.replaceState(history.state, '', `#${next}`);
      else {
        historyNav.push(`#${next}`);
        if (isSettings(next)) history.replaceState({ ...history.state, settingsOrigin: from }, '');
      }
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
  const section = path.split('/')[1] || 'ghosts';
  const settingsParams = new URLSearchParams(settingsOpen ? address.split('?')[1] : '');
  const settingsTab = settingsParams.get('tab');
  const legacySettings = settingsOpen ? legacySettingsDestination(settingsTab) : undefined;
  const closeSettings = () => {
    if (history.state?.settingsOrigin === workspace.current) historyNav.back();
    else navigate(workspace.current, { replace: true });
  };
  const workMetricsOpen = path === '/work' && params.get('view') === 'metrics';
  useEffect(() => {
    if (legacySettings && currentRoute() === address) navigateRef.current(legacySettings, { replace: true });
  }, [legacySettings, address]);
  const attentionCount = state ? currentDecisions(state).length : 0;
  const status = hostStatus(connection, Boolean(state), offlineSince, Date.now());

  // Old actor URLs survive only as links to their original, read-only transcripts.
  const ghostSegment = section === 'ghosts' ? path.split('/')[2] : undefined;
  const legacyChat = section === 'workspace' ? `/conversations${query ? `?${query}` : ''}`
    : section === 'home' || (section === 'ghosts' && path !== '/' && (!ghostSegment || ghostSegment === 'add' || ghostSegment === 'new' || ghostSegment === encodeURIComponent(defaultGhost?.id ?? '')))
      ? `/${query ? `?${query}` : ''}` : null;
  useEffect(() => {
    if (legacyChat && currentRoute() === route) navigateRef.current(legacyChat, { replace: true });
  }, [legacyChat, route]);
  const openGhost = section === 'ghosts'
    ? !ghostSegment || legacyChat ? defaultGhost ?? null : ghosts.find(ghost => encodeURIComponent(ghost.id) === ghostSegment) ?? null
    : null;
  const routeConversationId = params.get('conversation');
  const directConversationId = routeConversationId ?? openGhost?.directConversationId ?? null;
  const directConversation = state?.conversations.find(conversation => conversation.id === directConversationId
    && conversation.kind === 'direct' && conversation.ghostId === openGhost?.id
    && (routeConversationId !== null || conversation.scopeId == null));
  const displayedChatId = openGhost?.isDefault ? directConversation?.id : undefined;
  const workActivity = section === 'work' && path.split('/')[2]
    ? state?.works.find(work => work.id === decodeURIComponent(path.split('/')[2]))?.conversationId ?? null
    : undefined;
  const openChat = () => navigate('/');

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
    scopeId={codingScopeId} onActiveSession={setFocusedSession} onProjectSignals={setProjectSignals} detail={codingDetail} sessionId={embeddedSessionId} navigate={navigate}
    inProject={codingProjectId !== undefined}/> : null;
  const agentCrumbs = codingProjectId && state
    ? [{ label: routeLabels.scopes, path: '/scopes' },
      { label: state.scopes.find(scope => scope.id === codingProjectId)!.name, path: compact ? null : codingBack },
      ...(compact ? [] : [{ label: '에이전트', path: null }])]
    : null;
  const projectOpen = section === 'scopes' && selectedScope !== undefined && !params.has('new') && Boolean(state?.scopes.some(scope => scope.id === selectedScope));
  const ownsGeometry = section === 'ghosts' || section === 'mail' || section === 'coding' || projectOpen;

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
    { id: 'chat', label: routeLabels.conversations, group: '이동', onSelect: go('/') },
    { id: 'chat-history', label: uiTerms.conversationHistory, keywords: [routeLabels.workspace, '작업실'], group: '이동', onSelect: go('/conversations') },
    { id: 'inbox', label: uiTerms.inbox, keywords: ['확인할 일', '질문', '승인'], group: '이동', onSelect: go('/inbox') },
    { id: 'work', label: uiTerms.activity, keywords: [uiTerms.work, '작업 기록'], group: '이동', onSelect: go('/work') },
    { id: 'mail', label: '메일', group: '이동', onSelect: go('/mail') },
    { id: 'goals', label: uiTerms.goals, group: '이동', onSelect: go('/goals') },
    { id: 'scopes', label: routeLabels.scopes, group: '이동', onSelect: go('/scopes') },
    { id: 'unscoped-coding', label: routeLabels.unscopedCoding, group: routeLabels.scopes, keywords: ['코딩 에이전트', uiTerms.noProject, '샌드박스'], onSelect: go(workbenchPath(null)) },
    ...state.scopes.map(space => ({ id: `space:${space.id}`, label: space.name, group: routeLabels.scopes, onSelect: () => navigate(`/scopes/${space.id}`) })),
    ...decisionItems,
    ...workItems,
    ...settingsGroups.flatMap(group => group.ids.map(id => ({ id, label: id === 'team' ? uiTerms.ghostSettings : settingsPages[id].label,
      keywords: settingsPages[id].keywords ? [settingsPages[id].keywords] : undefined,
      group: group.folded ? uiTerms.advanced : uiTerms.settings, onSelect: go(settingsPath(id)) }))),
    ...(['duty', 'schedules', 'rules', 'slots', 'host', 'voice', ...(desktopShell ? ['desktop' as const] : [])] as const).map(id => ({
      id, label: settingsPages[id].label, keywords: settingsPages[id].keywords ? [settingsPages[id].keywords] : undefined,
      group: uiTerms.settings, onSelect: go(settingsPath(id)),
    })),
    { id: 'metrics', label: uiTerms.metrics, group: uiTerms.activity, onSelect: go(workMetricsPath) },
    { id: 'settings', label: uiTerms.settings, group: uiTerms.settings, onSelect: go('/settings') },
  ] : [];

  // The Ghost's look is the one source of portrait color and variation; the pets draw from it through DotAvatar.
  const portraits = Object.fromEntries(ghosts.map(ghost => [ghost.id, { body: ghost.look.body, shape: ghost.look.shape, face: ghost.look.face, mark: ghost.look.mark }]));

  const settingsPagesContent: React.ComponentProps<typeof Settings>['pages'] = {
    team: <GhostSettings onChat={openChat} navigate={navigate} selectedDetail={ghostSettingsDetail(settingsParams.get('detail'))}/>,
    duty: <DutySettings/>,
    vault: <VaultView/>,
    devices: <MobilePairing/>,
    schedules: <Schedules/>,
    activities: <Activities navigate={navigate}/>,
    connections: <Connections navigate={navigate} connect={settingsParams.get('connect') === 'mail' ? 'mail' : undefined}/>,
    slots: <SlotSettings/>,
    limits: <LimitSettings/>,
    mcp: <McpSettings/>,
    rules: <PolicySettings/>,
    history: <ConfigHistory/>,
    host: <HostView/>,
    coding: <PiConfigSettings/>,
    voice: <VoiceSettings/>,
    update: <UpdateSettings monitor={update}/>,
    desktop: desktopShell ? <>
      {desktopError && <Banner variant="warning" className="mb-4">{desktopError}</Banner>}
      <DesktopAvatarSettings/>
    </> : undefined,
  };

  const chatNotFound = <EmptyState icon={<CircleAlert/>} title="대화를 찾을 수 없습니다" action={<Button variant="outline" onClick={openChat}>Ghost 대화 열기</Button>}/>;
  const knownSections: Record<string, true> = { home: true, conversations: true, ghosts: true, scopes: true, inbox: true, work: true, mail: true, goals: true, coding: true, settings: true, workspace: true };

  const decisionDrafts = useDecisionDrafts(state?.decisions);
  const setup = state && modelSetup(state);
  // Compact detail panes already introduce the full title in their own header.
  const compactParent = compact && (section === 'conversations' ? routeLabels.workspace : section === 'ghosts' && params.has('thread') ? '스레드'
    : section === 'work' && path.split('/')[2] ? '맡긴 일' : null);
  const setupInChat = section === 'ghosts' && openGhost?.isDefault && !openGhost.model && !directConversation?.model && !!directConversation;
  const openingChat = section === 'ghosts';
  const loadingView = state || status.state === 'offline' ? null : openingChat
    ? <SkeletonChat label="대화를 불러오는 중" className="mx-auto max-w-3xl px-6"/>
    : <SkeletonRows label="작업실을 불러오는 중" className="p-6"/>;
  const sidebar = <WorkspaceSidebar state={state} currentConversationId={section === 'ghosts' ? directConversation?.id : undefined} section={codingProjectId ? 'scopes' : section}
    selectedScope={params.has('new') || focusedSession || embeddedSessionId ? undefined : projectScopeId ?? (codingOpen ? codingScopeId : undefined)}
    sessions={state && <ActiveSessions state={state} navigate={navigate} current={embeddedSessionId ?? focusedSession} disabled={settingsOpen || paletteOpen}/>}
    projectSignals={codingOpen ? projectSignals : undefined} attentionCount={attentionCount}
    status={status} navigate={navigate}/>;

  return <div className="ghost-root">
    <DecisionDrafts.Provider value={decisionDrafts}>
    <PortraitAppearances.Provider value={portraits}>
      <AvatarProvider animate={preferences.animate}>
        <CallProvider ghosts={ghosts} engine={state?.settings.voice?.engine} connection={connection}>{callTray =>
        <AppFrame desktop={desktopShell} macOSInset={desktopMac ? 80 : 0}
          section={section} attentionCount={attentionCount} navigate={navigate}
          detached={Boolean(workspaceWindow)}
          hideDock={Boolean(workspaceWindow) || codingDetail || (section === 'ghosts' && path !== '/') || (section === 'work' && (workMetricsOpen || Boolean(path.split('/')[2])))}
          location={workspaceWindow && (section !== 'scopes' || selectedScope !== workspaceWindow.scopeId || params.has('view'))
            ? <Button variant="ghost" size="sm" onClick={() => {
              void returnWorkspaceWindow(workspaceWindow.scopeId, workspaceWindow.tabId).catch(reason => setWindowError(String(reason)));
            }}>원래 창으로 합치기</Button>
            : <TitleNav crumbs={compactParent ? [{ label: compactParent, path: null }] : agentCrumbs ?? crumbsFor(route, state)} canBack={historyNav.canBack} canForward={historyNav.canForward}
            compactBack={section === 'ghosts' ? (path !== '/' || routeConversationId ? '/conversations' : undefined)
              : section === 'work' ? (workMetricsOpen || path.split('/')[2] ? '/work' : '/conversations')
              : section === 'goals' || section === 'mail' ? '/conversations'
              : codingDetail ? codingBack
              : codingOpen && !codingProjectId ? '/scopes'
              : section === 'scopes' ? '/conversations' : undefined}
            onBack={historyNav.back} onForward={historyNav.forward} navigate={navigate}/>}
          island={state && <ActivityIsland state={state} navigate={navigate} countDecisions={!projectScopeId}/>}
          portrait={defaultGhost && <DotAvatar profileId={defaultGhost.id} tone={toneFor(defaultGhost.id)} size={22}/>}
          duty={state && <DutySwitch state={state}/>}
          themeToggle={<button type="button" className="shell-icon-button" aria-label="다크 모드" aria-pressed={resolvedTheme === 'dark'}
            title={resolvedTheme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'} onClick={() => updatePreferences({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })}><Contrast aria-hidden="true"/></button>}
          browserConversation={displayedChatId ?? defaultGhost?.directConversationId} workActivity={workActivity}
          callTray={callTray} sidebar={compact ? null : sidebar} fill={ownsGeometry} commands={commandItems}
          searchCommands={searchCompletedWork} paletteOpen={paletteOpen} onPaletteOpenChange={setPaletteOpen}>
          {windowError && <Banner variant="warning" className="shrink-0">{windowError}</Banner>}
          {/* Connection banners stay in view while the sheet scrolls (`.connection-banner`). */}
          {(status.state === 'offline' || (compact && status.state === 'reconnecting' && !status.quiet)) && <div className="connection-banner">
            {status.state === 'offline' ? <Banner variant="danger" action={<Button variant="outline" onClick={() => store.refresh()}>다시 연결</Button>}>
              {state ? '호스트와 연결이 끊겼습니다.' : '호스트에 연결할 수 없습니다.'}{' '}
              <a className="underline" href={`#${connectionStatusPath}`}>{uiTerms.connectionStatus}</a>
            </Banner>
              /* iPhone has no sidebar badge: the banner slot carries 재연결 중… once the silent window ends. */
              : <Banner variant="warning">{status.label}</Banner>}
          </div>}
          <UpdatePrompt monitor={update} navigate={navigate}/>
          {state && !state.runtime.ready && !(setup && setupInChat) && section !== 'coding' &&
            <Banner variant={setup ? 'info' : 'warning'} className="mb-4" action={<Button variant="outline" onClick={() => setup === 'providers' ? navigate(settingsPath('providers')) : navigate('/settings?tab=models')}>{setup === 'providers' ? '제공자 설정' : '모델 설정'}</Button>}>
              {setup === 'providers' ? '대화하려면 먼저 모델 제공자를 연결해 주세요.' : setup === 'models' ? '대화에 쓸 기본 모델을 선택해 주세요.' : `Ghost가 지금 응답할 수 없습니다. ${state.runtime.detail}`}
            </Banner>}
          {settingsOpen && !legacySettings &&
            <SettingsDialog compact={compactSettings} tab={settingsTab} onClose={closeSettings}
              onBack={() => navigate(settingsTab === 'team' && ghostSettingsDetail(settingsParams.get('detail')) ? ghostSettingsPath() : '/settings')}>
              {state || settingsTab === 'host'
                ? <Settings compact={compactSettings} tab={settingsTab} providerId={settingsParams.get('provider')} navigate={navigate}
                    preferences={preferences} updatePreferences={updatePreferences} storageError={storageError} pages={settingsPagesContent} monitor={update}/>
                : <Button variant="outline" onClick={() => navigate(connectionStatusPath)}>연결 상태 확인</Button>}
            </SettingsDialog>}
          {!state && loadingView}
          {state && <>
            {section === 'conversations' && <Conversations state={state} navigate={navigate}/>}
            {section === 'inbox' && <InboxView state={state} navigate={navigate} focusDecisionId={params.get('decision')} focusNews={params.get('news') === '1'}/>}
            {section === 'mail' && <MailView navigate={navigate}/>}
            {!codingProjectId && workbench}
            {section === 'goals' && <Goals state={state} navigate={navigate}/>}
            {section === 'work' && (workMetricsOpen ? <WorkMetrics/> : path.split('/')[2]
              ? <WorkDetail state={state} workId={decodeURIComponent(path.split('/')[2])} navigate={navigate}/>
              : <WorkView state={state} navigate={navigate} filterGhostId={params.get('ghost')} createRequested={params.get('new') === '1'} onCreateClosed={clearCreateRequest}/>)}
            {section === 'ghosts' && (openGhost && (directConversation || (routeConversationId === null && openGhost.isDefault))
              ? <GhostChat key={`${openGhost.id}:${directConversation?.id ?? 'empty'}`} ghost={openGhost} state={state}
                setup={setupInChat ? setup : null} conversationId={directConversation?.id ?? null} threadId={params.get('thread')} navigate={navigate} initialScopeIds={params.getAll('scope').slice(0, 8)}/>
              : chatNotFound)}
            {(section === 'scopes' || codingProjectId && !legacyAgentIndex) && <ScopesView key={`${projectScopeId ?? 'empty'}:${params.get('new') ?? ''}`} selectedScope={projectScopeId} navigate={navigate} route={route}
              detached={Boolean(workspaceWindow)} windowTabId={workspaceWindow?.scopeId === projectScopeId ? workspaceWindow?.tabId : undefined}
              section={workspaceWindow ? undefined : params.get('view') ?? undefined} onSectionChange={view => navigate(`/scopes/${encodeURIComponent(projectScopeId!)}?view=${view}`)}
              agent={codingProjectId ? workbench : undefined}
              codingByDefault={Boolean(selectedScope && !workspaceWindow && routeConversationId === null && !params.has('newChat') && !params.has('legacyChat'))}
              projectConversation={selectedScope
                ? (id, onOpen, folderHost, paneMenu, focused) => <Workbench onActiveSession={focused ? setFocusedSession : undefined} key={id ?? 'new'} scopes={state.scopes} works={state.works} ghosts={state.ghosts} compact={compact}
                    scopeId={selectedScope} onProjectSignals={setProjectSignals} detail sessionId={id} inProject projectFolderHost={folderHost} projectPaneMenu={paneMenu}
                    navigate={(target, options) => {
                      const [destination, search] = target.split('?');
                      const query = new URLSearchParams(search);
                      const session = query.get('session');
                      if (destination === `/coding/${encodeURIComponent(selectedScope)}` && (session || query.get('launch') === '1')) onOpen(session);
                      else navigate(target, options);
                    }}/>
                : undefined}
              conversationId={routeConversationId} newChatRequested={params.get('newChat') === '1'}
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

            {(!knownSections[section] || (section === 'coding' && !codingOpen)) && <EmptyState icon={<CircleAlert/>} title="이 화면을 찾을 수 없습니다" description="주소가 이동했거나 잘못되었을 수 있습니다."
              action={<Button variant="outline" onClick={() => navigate('/')}>홈으로</Button>}/>}
          </>}
        </AppFrame>
        }</CallProvider>
      </AvatarProvider>
    </PortraitAppearances.Provider>
    </DecisionDrafts.Provider>
  </div>;
}
