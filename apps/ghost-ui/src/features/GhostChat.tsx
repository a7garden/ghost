import { Fragment, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChatIdentitySlot, ChatNavigationSlot, CompactTitleSlot } from '../components/AppFrame';
import { ArrowRight, ChevronDown, CircleAlert, GitBranch, History, ListFilter, MessageSquare, MessageSquareMore, Monitor, PencilLine, X } from 'lucide-react';
import { Button, Conversation, Popover, PopoverContent, PopoverTrigger, Row, SkeletonChat } from '../ui'
import { TERMINAL_WORK_STATES, type Conversation as ConversationRow, type Ghost, type GhostTool, type Message, type State, type Work } from '@ghost/contract';
import { settingsPath } from '../pets/settingsNavigation';
import { GhostProfile } from '../components/GhostProfile';
import { DutySwitch } from '../components/DutySwitch';
import { projectGhostActivity } from '../components/AgentStatus';
import { OpenWorkProvider, PresenceAvatar, StateGlyph, ThreadCard, workGlyph } from '../components/agent';
import { ConversationStart } from '../components/ConversationStart';
import { ActivityIsland } from '../components/agent/ActivityIsland';
import { glyphLabel } from '../components/agent/StateGlyph';
import { Transcript, type TranscriptExtra } from '../components/TranscriptMessage';
import { OutgoingMessage } from '../components/OutgoingMessage';
import { quoteForReply } from '../components/MessageMenu';
import { ChatComposer } from './ChatComposer';
import { composerDrafts } from './composerDrafts';
import { conversationName, conversationWorks } from './conversationThreads';
import { NewConversation, RenameConversation, useNewConversation } from './NewConversation';
export { conversationName } from './conversationThreads';
import { lastReply, useNextSuggestions } from './nextSuggestions';
import { chatDecisions, DecisionCard } from './Decision';
import { ChatDecisions } from './ChatDecisions';
import { useBrowserDock } from './BrowserDock';
import { useBrowserNote } from './BrowserInspector';
import { BrowserWorkspace } from './BrowserLiveView';
import { BrowserPaneContext } from './BrowserPaneContext';
import { browserHandoffProposal } from './decisionText';
import { GhostDesignEditor } from './GhostDesign';
import { ThreadPanel } from './ThreadPanel';
import { GhostAgenda } from './GhostAgenda';
import { useConversationFeed } from './conversationFeed';
import { useOutbox } from './outbox';
import { newsNotifications } from './notificationRoute';
import { conversationSuggestions } from './conversationSuggestions';
import { currentDecisions, pendingDecisions, type DotState } from './ghostState';
import { relativeTime, useNow } from './time';
import { uiTerms } from '../uiText';
import { useHost } from '../host/context';
import type { BrowserSession } from '../host/client';
import { useCompact, usePaneWidth, useTouch } from '../ui/adaptive';
import { recoverMessage, type RecoveredMessage } from './composerRecovery';
import { useCallActions } from './call/CallProvider';
import { callStartBlock } from './call/call-state';
import { toolLabels } from './toolLabels';
import './Chat.css';

/** How often the conversation re-checks whether the Ghost's browser session is still there. */
const SESSION_POLL_MS = 4000;

/**
 * The browser session the host keeps for the open conversation, polled only while the screen is
 * visible and the Ghost may drive a browser at all; the last answer stays while the host is away.
 */
function useBrowserSession(conversationId: string | null, enabled: boolean): BrowserSession | null {
  const { client } = useHost();
  const [session, setSession] = useState<BrowserSession | null>(null);
  useEffect(() => {
    if (!conversationId || !enabled) { setSession(null); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const { sessions } = await client.browserSessions();
        if (alive) setSession(sessions.find(item => item.conversationId === conversationId) ?? null);
      } catch { /* the host is away; the next tick retries */ }
      if (alive && document.visibilityState === 'visible') timer = setTimeout(() => void poll(), SESSION_POLL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !alive) return;
      if (timer !== null) clearTimeout(timer);
      void poll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    if (document.visibilityState === 'visible') void poll();
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [client, conversationId, enabled]);
  return session?.conversationId === conversationId ? session : null;
}

function ConversationBrief({ state, now }: { state: State; now: number }) {
  const requests = currentDecisions(state).length;
  const news = newsNotifications(state).filter(item => item.readAt === null && item.createdAt > now - 7 * 86_400_000).length;
  if (!requests && !news) return null;
  return <nav className="conversation-brief" aria-label="최근 소식과 요청">
    {requests > 0 && <a href="#/inbox" data-attention>{uiTerms.inbox} {requests}건<ArrowRight size={14} aria-hidden="true"/></a>}
    {news > 0 && <a href="#/inbox?news=1">읽지 않은 소식 {news}건<ArrowRight size={14} aria-hidden="true"/></a>}
  </nav>;
}

export function GhostChat({ ghost, state, setup, conversationId, threadId: routeThreadId, navigate, initialScopeIds = [], toolsHost, workspacePane }: {
  ghost: Ghost;
  state: State;
  setup?: 'providers' | 'models' | null;
  /** The conversation on screen; null when this Ghost has none yet. */
  conversationId: string | null;
  /** A thread opened beside the conversation (`?thread=`). */
  threadId: string | null;
  navigate(path: string): void;
  initialScopeIds?: string[];
  /** Where the tools render when the host screen carries them in its own bar; `null` until that bar mounts. */
  toolsHost?: HTMLElement | null;
  /** Project panes keep their own work overlay instead of changing the project's selected conversation. */
  workspacePane?: { focused: boolean };
}) {
  const { client } = useHost();
  const calls = useCallActions();
  const touch = useTouch();
  const compact = useCompact();
  const layout = useRef<HTMLDivElement>(null);
  const width = usePaneWidth(layout);
  const returnFocus = useRef<HTMLElement | null>(null);
  const returnThreadId = useRef<string | null>(null);
  const previousPane = useRef<'thread' | 'browser' | null>(null);
  const titleSlot = useContext(CompactTitleSlot);
  const toolsSlot = toolsHost !== undefined ? toolsHost : titleSlot;
  const showHead = !compact && toolsHost === undefined;
  const identitySlot = useContext(ChatIdentitySlot);
  const navigationSlot = useContext(ChatNavigationSlot);
  const centeredIdentity = showHead && identitySlot;
  const [dockOpen, setDockOpen] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const dockTrigger = useRef<HTMLButtonElement>(null);
  const dockId = useId();
  const closeDock = () => { setDockOpen(false); dockTrigger.current?.focus(); };
  const now = useNow();
  const conversations = state.conversations
    .filter(conversation => conversation.ghostId === ghost.id && conversation.kind === 'direct')
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  const currentConversation = conversations.find(conversation => conversation.id === conversationId);
  const projectId = currentConversation?.scopeId ?? null;
  const project = projectId === null ? undefined : state.scopes.find(scope => scope.id === projectId);
  const readOnly = projectId !== null && !project ? '삭제되었거나 열 수 없는 프로젝트의 대화입니다.'
    : ghost.deletedAt !== null || ghost.state === 'retired' ? '보관된 Ghost의 대화입니다.'
    : ghost.state === 'paused' ? 'Ghost를 재개하면 이 대화에 메시지를 보낼 수 있습니다.'
    : project?.state === 'paused' ? '프로젝트를 재개하면 이 대화에 메시지를 보낼 수 있습니다.' : null;
  const { feed: page, loading, olderLoading, loadOlder, error: readError, reload } = useConversationFeed(conversationId);
  const [error, setError] = useState('');
  const newChat = useNewConversation(navigate);
  useEffect(() => { if (newChat.error) setError(newChat.error); }, [newChat.error]);
  const [savedDraft] = useState(() => conversationId ? composerDrafts(client).get(conversationId) : undefined);
  const [draft, setDraft] = useState(savedDraft?.text ?? '');
  const instanceId = useId();
  const keyboardHelpId = `composer-keyboard-help-${instanceId}`;
  const [recoveredMessage, setRecoveredMessage] = useState<RecoveredMessage | null>(null);
  const [followKey, setFollowKey] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const outbox = useOutbox(conversationId, page.messages);
  // 버리기 takes the message back into the composer, ahead of anything typed since.
  const takeBack = (requestId: string) => {
    const command = outbox.discard(requestId);
    if (!command) return;
    setDraft(current => current.trim() ? `${command.text}\n\n${current}` : command.text);
    setRecoveredMessage(previous => recoverMessage(previous, command, requestId));
    inputRef.current?.focus();
  };

  const run = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : '요청을 처리하지 못했습니다.'); } };
  const stop = () => { if (conversationId && !readOnly) void run(() => client.send({ type: 'message.cancel', conversationId })); };
  const ghostPath = ghost.isDefault ? '/' : `/ghosts/${encodeURIComponent(ghost.id)}`;
  const chatPath = `${ghostPath}${conversationId && conversationId !== ghost.directConversationId ? `?conversation=${encodeURIComponent(conversationId)}` : ''}`;
  const [localThreadId, setLocalThreadId] = useState<string | null>(null);
  const works = useMemo(() => conversationWorks(state.works, conversationId, projectId), [state.works, conversationId, projectId]);
  const candidateThreadId = workspacePane ? workspacePane.focused ? localThreadId : null : routeThreadId;
  const threadId = !readOnly && works.some(work => work.id === candidateThreadId) ? candidateThreadId : null;
  const rememberPaneTrigger = () => {
    const focused = document.activeElement;
    if (!previousPane.current && focused instanceof HTMLElement && focused !== document.body) returnFocus.current = focused;
  };
  const openWork = (id: string) => navigate(`/work/${encodeURIComponent(id)}`);
  const openThread = (id: string, fromTranscript = false) => {
    if (readOnly || !works.some(work => work.id === id)) { openWork(id); return; }
    if (fromTranscript && !previousPane.current) returnThreadId.current = id;
    rememberPaneTrigger();
    setBrowserOpen(false);
    if (workspacePane) setLocalThreadId(id);
    else navigate(`${chatPath}${chatPath.includes('?') ? '&' : '?'}thread=${encodeURIComponent(id)}`);
  };
  const closeThread = () => {
    if (workspacePane) setLocalThreadId(null);
    else navigate(chatPath);
  };
  // The panel stays mounted while it slides out after the thread closes; a new thread replaces it at once.
  const [panelId, setPanelId] = useState(threadId);
  if (threadId && threadId !== panelId) setPanelId(threadId);
  const panelClosing = !threadId && panelId !== null;

  const live = page.live;
  const hasContent = page.messages.length > 0 || outbox.rows.length > 0;
  const speaker = (message: Message) => message.role === 'user' ? '나' : message.role === 'tool' ? '도구 기록' : message.role === 'note' ? '기록' : ghost.name;
  // The in-app browser shows only when the Ghost may drive one at all; the toggle follows the session.
  const dock = useBrowserDock();
  const browserCapable = !readOnly && ghost.tools.some(tool => tool.startsWith('browser_'));
  const browserSession = useBrowserSession(conversationId, browserCapable && !dock);
  const paneFocused = workspacePane?.focused ?? true;
  const [browserOpen, setBrowserOpen] = useState(false);
  useBrowserNote(!readOnly && !threadId && conversationId && paneFocused ? 'chat:' + conversationId : undefined, text => {
    setDraft(old => old ? old + '\n\n' + text : text);
    if (!dock) setBrowserOpen(false);
    inputRef.current?.focus({ preventScroll:true });
  });
  const [dismissedHandoffId, setDismissedHandoffId] = useState<string | null>(null);
  useEffect(() => { setBrowserOpen(false); }, [conversationId]);
  const busy = Boolean(currentConversation?.busy);
  const running = busy || Boolean(live?.running);
  const lastMessage = lastReply(page.messages, message => message.role === 'user' || message.role === 'assistant');
  const suggestions = useNextSuggestions(conversationId, lastMessage?.id ?? null,
    !setup && !readOnly && !running && !draft && lastMessage?.role === 'assistant' && outbox.rows.length === 0);
  const names = new Map(state.ghosts.map(item => [item.id, item.name]));
  const waiting = new Set(pendingDecisions(state).filter(decision => decision.workId).map(decision => decision.workId!));
  // An open thread's own decisions stay in its panel, but still count toward the conversation's state.
  const pending = useMemo(() => readOnly || !conversationId ? [] : chatDecisions(state, ghost.id, conversationId, works),
    [readOnly, state, ghost.id, conversationId, works]);
  const decisions = threadId ? pending.filter(decision => decision.workId !== threadId) : pending;
  // The request and its browser belong in the same pane, including when that pane covers the chat.
  const liveHandoff = !threadId && decisions.find(decision =>
    decision.conversationId === conversationId && browserHandoffProposal(decision)?.live);
  const watchingHere = !!conversationId && dock?.watchingId === conversationId;
  const activeHandoff = !watchingHere && liveHandoff && liveHandoff.id !== dismissedHandoffId && paneFocused ? liveHandoff : null;
  const paneOpen = !readOnly && paneFocused && !threadId && Boolean(activeHandoff || browserOpen);
  const activePane = threadId ? 'thread' : paneOpen ? 'browser' : null;
  const threadOverlay = panelId !== null && width < 800;
  const overlay = activePane === 'thread' ? threadOverlay : activePane === 'browser' && width < 940;
  const handoffOpen = Boolean(activeHandoff);
  const focusComposer = useEffectEvent(() => {
    if (!touch && !handoffOpen && paneFocused) inputRef.current?.focus();
  });
  useEffect(() => { focusComposer(); }, [conversationId, touch, handoffOpen]);
  const closeBrowser = () => {
    setBrowserOpen(false);
    if (activeHandoff) setDismissedHandoffId(activeHandoff.id);
  };
  useLayoutEffect(() => {
    const previous = previousPane.current;
    previousPane.current = activePane;
    if (!previous && activePane && !returnFocus.current) {
      const focused = document.activeElement;
      returnFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    }
    if (!activePane && !previous && !returnFocus.current) return;
    const frame = requestAnimationFrame(() => {
      if (activePane) {
        if (!handoffOpen) layout.current?.querySelector<HTMLElement>(activePane === 'thread' ? '.thread-panel' : '.browser-pane')?.focus({ preventScroll: true });
      } else {
        const trigger = returnFocus.current;
        returnFocus.current = null;
        const originId = returnThreadId.current;
        returnThreadId.current = null;
        const origin = originId ? layout.current?.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(originId)}"]`) : null;
        const selector = previous === 'browser' ? '.chat-browser' : '.chat-tool[title="스레드"]';
        const fallback = toolsSlot?.querySelector<HTMLElement>(selector) ?? layout.current?.querySelector<HTMLElement>(selector);
        (origin ?? (trigger?.isConnected ? trigger : fallback ?? inputRef.current))?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activePane, threadId, handoffOpen, toolsSlot]);

  const closeBrowserFromBack = useEffectEvent(() => closeBrowser());
  useEffect(() => {
    if (activePane !== 'browser' || !overlay || !paneFocused) return;
    const back = (event: Event) => { event.preventDefault(); closeBrowserFromBack(); };
    window.addEventListener('ghost:back', back);
    return () => window.removeEventListener('ghost:back', back);
  }, [activePane, overlay, paneFocused]);
  const openBrowser = () => {
    rememberPaneTrigger();
    if (threadId) closeThread();
    if (liveHandoff) setDismissedHandoffId(null);
    else if (dock) dock.open();
    else setBrowserOpen(true);
  };
  const setHandoff = dock?.setHandoff;
  const handoffId = liveHandoff && liveHandoff.id;
  const closeBrowserDock = useEffectEvent(() => dock?.close());
  useEffect(() => {
    if (!handoffId || !paneFocused || !setHandoff) return;
    if (watchingHere) {
      // The activity pane already owns this transfer. Closing it is not an answer.
      setDismissedHandoffId(handoffId);
      return;
    }
    if (dismissedHandoffId === handoffId && dock?.visible) return;
    closeBrowserDock();
    setHandoff({ toggle: () => setDismissedHandoffId(id => id === handoffId ? null : handoffId) });
    return () => setHandoff(null);
  }, [handoffId, paneFocused, setHandoff, watchingHere, dismissedHandoffId, dock?.visible]);
  const currentTool = live?.tools.at(-1)?.name;
  const nowDoing = currentTool ? toolLabels[currentTool as GhostTool] ?? currentTool
    : live?.thinking && !live.partial ? '생각 중' : '응답 중';
  const work = pending.length === 0 && !running && !readOnly ? works
    .find(item => item.state === 'running' || item.state === 'verifying' || item.state === 'blocked' || item.state === 'waiting') : undefined;
  const presence: DotState = pending.length > 0 || work?.state === 'blocked' ? 'attention'
    : running || work?.state === 'running' || work?.state === 'verifying' ? 'working' : 'idle';
  const status = pending.length > 0 ? `확인 필요 ${pending.length}`
    : running ? `작업 중 · ${nowDoing}`
    : work ? `${work.state === 'blocked' ? '막힘' : work.state === 'waiting' ? '응답 대기' : '작업 중'} · ${work.title}`
    : '대기';
  const workPath = project ? `/scopes/${encodeURIComponent(project.id)}?view=work` : '/work';
  // A thread enters the activity group for the turn where it began and stays live there.
  const delegatesByRoot = new Map<string, Work[]>();
  for (const child of works) {
    if (!child.parentId) continue;
    const group = delegatesByRoot.get(child.rootId);
    if (group) group.push(child);
    else delegatesByRoot.set(child.rootId, [child]);
  }
  const reviewing = new Set(pending.filter(item => item.kind === 'accept_result').map(item => item.workId));
  const extras: TranscriptExtra[] = conversationId ? works
    .filter(work => work.originConversationId === conversationId && !work.parentId)
    .map(work => {
      const delegates = (delegatesByRoot.get(work.id) ?? [])
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(child => ({ work: child, ghostName: names.get(child.ghostId) ?? 'Ghost', needsOwner: waiting.has(child.id) }));
      return { key: `thread:${work.id}`, at: work.createdAt, returnsAs: TERMINAL_WORK_STATES.includes(work.state) ? work.id : undefined, node: <ThreadCard work={work} ghostName={names.get(work.ghostId) ?? 'Ghost'}
        needsOwner={waiting.has(work.id)} reviewing={reviewing.has(work.id)} now={now} delegates={delegates} selected={threadId === work.id}
        onOpen={() => openThread(work.id, true)} onOpenPage={() => openWork(work.id)}/> };
    }) : [];

  const empty = !hasContent && !running && !loading && !readError && !error && extras.length === 0;
  const welcome = setup && empty && !readOnly && !draft && !savedDraft && !pending.length;
  const setupLink = setup && <Button asChild><a href={`#${settingsPath(setup)}`}>
    {setup === 'providers' ? '제공자 설정' : '기본 모델 선택'}<ArrowRight aria-hidden="true"/>
  </a></Button>;

  const callBlocked = calls ? callStartBlock(ghost, calls.occupied) : null;
  const profilePresence = workspacePane && presence === 'attention' && pending.some(decision => decision.kind !== 'accept_result') ? 'idle' : presence;
  const profile = <GhostProfile ghostID={ghost.id} name={ghost.name} presence={profilePresence}
      onCall={calls && !callBlocked && !readOnly && projectId === null ? trigger => calls.start(ghost, trigger) : undefined}
      activity={{ model: projectGhostActivity(ghost, {
        ...state, decisions: pending, works, conversations: currentConversation ? [currentConversation] : [],
      }), onInspectWork: openWork, onCancelTurn: readOnly ? undefined : id => void run(() => client.send({ type: 'message.cancel', conversationId: id })) }}
      onOpenWork={() => navigate(workPath)}
      onManage={readOnly ? undefined : () => navigate('/settings?tab=team')}
      design={readOnly ? undefined : <GhostDesignEditor ghostId={ghost.id}/>}/>
  const threadWorks = works.filter(work => !work.parentId);
  const hasActivityDock = showHead && !!titleSlot && width >= 800;
  const showDock = hasActivityDock && dockOpen && !activePane && !panelId;
  const activities = showDock && !attentionOnly ? threadWorks
    .filter(work => TERMINAL_WORK_STATES.includes(work.state))
    .sort((a, b) => b.updatedAt - a.updatedAt) : [];
  const today = new Date(now).toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const canOpenBrowser = Boolean(conversationId && (browserCapable || liveHandoff || paneOpen));
  const history = !workspacePane && !(compact && (threadId || overlay)) && <DirectConversations ghost={ghost} state={state} conversations={conversations} currentId={conversationId} projectId={projectId} now={now}
    navigate={navigate} onOpen={id => navigate(id === ghost.directConversationId ? ghostPath : `${ghostPath}?conversation=${encodeURIComponent(id)}`)}
    onStart={id => navigate(`/scopes/${encodeURIComponent(id)}?newChat=1`)} />;
  const agenda = !readOnly && <GhostAgenda ghost={ghost} state={state} navigate={navigate} conversationId={projectId === null ? undefined : conversationId ?? undefined}/>;
  const tools = <div className="chat-tools" role="group" aria-label="대화 도구">
    {(!showHead || titleSlot && !centeredIdentity) && profile}
    {workspacePane && <span className="chat-tools__receiver" title={ghost.name}>{ghost.name}</span>}
    {!navigationSlot && history}
    {workspacePane && <a href={`#${chatPath}`} className="chat-tool" aria-label="Ghost에서 이 대화 열기" title="Ghost에서 이 대화 열기"><MessageSquare aria-hidden="true"/></a>}
    {!hasActivityDock && <Threads works={threadWorks} waiting={waiting} now={now}
      onOpenWork={openThread} onOpenAll={() => navigate(workPath)}/>}
    {!hasActivityDock && agenda}
    {canOpenBrowser && !dock &&
      <button type="button" className="chat-tool chat-browser" aria-pressed={paneOpen} data-live={browserSession || liveHandoff ? '' : undefined}
        aria-label="브라우저 화면" title="브라우저 화면" onClick={paneOpen ? closeBrowser : openBrowser}>
        <Monitor aria-hidden="true"/>
      </button>}
  </div>;
  const outgoing = readOnly ? [] : outbox.rows.map(({ entry, note }) => <OutgoingMessage key={entry.requestId} label="나" text={entry.command.text}
    scopes={project ? [project] : (entry.command.scopeId ? [entry.command.scopeId] : []).flatMap(id => state.scopes.filter(space => space.id === id))}
    attachments={entry.command.attachments ?? []} state={entry.state} note={note}
    onRetry={() => outbox.retry(entry.requestId)} onDiscard={() => takeBack(entry.requestId)}/>);
  return <OpenWorkProvider value={openThread}><div ref={layout} className="chat-layout" data-thread={threadId ? '' : undefined}
    data-titlebar-tools={showHead && !!titleSlot || undefined}
    data-activity-space={showHead && width >= 800 && !activePane && !panelId || undefined}
    data-thread-overlay={threadOverlay || undefined} data-overlay={overlay ? activePane : undefined}>
    {centeredIdentity && createPortal(profile, centeredIdentity)}
    {navigationSlot && history && createPortal(history, navigationSlot)}
    {toolsSlot && !threadId && !overlay && createPortal(<>{workspacePane ? <Popover>
      <PopoverTrigger asChild><Button variant="ghost" size="icon" className="project-chat-tools-trigger" aria-label="대화 도구" title="대화 도구"><MessageSquareMore aria-hidden="true"/></Button></PopoverTrigger>
      <PopoverContent align="end" className="project-chat-tools-menu" aria-label="대화 도구">{tools}</PopoverContent>
    </Popover> : tools}{showHead && width < 800 && <ActivityIsland state={state} navigate={navigate}/>}{showHead && width >= 800 && !activePane &&
      <button type="button" className="chat-tool chat-activity-toggle" ref={dockTrigger}
        aria-label="활동" title="활동" aria-expanded={showDock} aria-controls={showDock ? dockId : undefined}
        onClick={() => setDockOpen(open => !open)}><History aria-hidden="true"/></button>}</>, toolsSlot)}
    <Conversation label={ghost.isDefault ? `${ghost.name}와 대화` : `보관된 대화: ${ghost.name}`} transcriptLabel={uiTerms.conversationHistory} jumpToLatestLabel="최신 메시지"
      standaloneNavigation={Boolean(readOnly)} navigationEnabled={hasContent || works.length > 0}
      scrollKey={`${page.messages.length}:${outbox.rows.length}:${live?.running ? 1 : 0}:${live?.partial ? 1 : 0}`} followKey={followKey}
      header={showHead && !titleSlot ? <div className="chat-head" data-presence={presence}>
        {profile}
        <div className="chat-head__identity">
          <h1 className="chat-head__name" title={ghost.name}>{ghost.name}</h1>
          <p className="chat-head__state" title={status}>{status}</p>
        </div>
        {tools}
      </div> : null}
      composer={readOnly ? <p className="chat-readonly" role="status">{readOnly}</p> : welcome ? null : <>
        {setup && !loading && <div className="chat-setup" role="status">
          <span>{setup === 'providers' ? '대화하려면 모델 제공자를 연결해 주세요.' : '대화에 쓸 기본 모델을 선택해 주세요.'}</span>
          {setupLink}
        </div>}
        <BrowserPaneContext.Provider value={liveHandoff ? { conversationId: liveHandoff.conversationId, open: openBrowser } : null}>
          <ChatDecisions state={state} navigate={navigate} decisions={decisions.filter(decision => decision.kind !== 'accept_result' && decision.id !== (watchingHere ? handoffId : activeHandoff?.id))}
            onOpenWork={openThread}/>
        </BrowserPaneContext.Provider>
        <ChatComposer ghost={ghost} conversationId={conversationId}
          onNew={() => projectId ? navigate(`/scopes/${encodeURIComponent(projectId)}?newChat=1`) : void newChat.start()}
          onBrowser={canOpenBrowser ? openBrowser : undefined} running={running} busy={busy} draft={draft} setDraft={setDraft}
          promptHistory={() => page.messages.flatMap(message =>
            message.role === 'user' && (message.origin === null || message.origin === 'owner') ? [message.text] : [])}
          saved={savedDraft} recoveredMessage={recoveredMessage} setRecoveredMessage={setRecoveredMessage} inputRef={inputRef} initialScopeIds={initialScopeIds} project={project}
          inputId={workspacePane ? `message-input-${instanceId}` : undefined} keyboardHelpId={keyboardHelpId}
          onPost={command => { setFollowKey(key => key + 1); outbox.post(command); }} onStop={stop} onError={setError} nextMessages={suggestions.filter(item => !page.messages.slice(-12).some(row => row.role === 'assistant' && row.text.trim() === item.trim()))}/>
      </>}
      footer={<>
        {readError && <div className="chat-error" role="alert"><CircleAlert size={15} aria-hidden="true"/><span>{readError}</span>
          <Button type="button" variant="ghost" size="sm" onClick={reload}>다시 시도</Button></div>}
        {error && <div className="chat-error" role="alert"><CircleAlert size={15} aria-hidden="true"/><span>{error}</span><Button type="button" variant="ghost" size="icon" className="size-6 shrink-0" aria-label="오류 메시지 닫기" onClick={() => setError('')}><X size={14}/></Button></div>}
        {!welcome && !readOnly && <p id={keyboardHelpId} className="sr-only m-0">{touch ? '보내기 버튼으로 전송 · Return으로 줄바꿈' : 'Enter로 보내기 · Shift + Enter로 줄바꿈 · 빈 입력창에서 위쪽 화살표로 이전 메시지 불러오기 · Ctrl + Shift + F로 대화에서 찾기'}{busy ? ' · 추가 지시는 진행 중인 응답에 전달됩니다.' : ''}</p>}
      </>}>
      {empty && (readOnly
        ? <ConversationStart title="대화 기록이 없습니다"/>
        : welcome ? <ConversationStart mark={<PresenceAvatar ghostId={ghost.id} state="idle" size={80}/>}
            title={setup === 'providers' ? 'Ghost와 첫 대화를 시작해 보세요' : '어떤 모델로 대화할까요?'}>
            <div className="conversation-start__setup">
              <p>{setup === 'providers'
                ? '대화에서 일을 맡기면 제가 진행 상황과 결과를 여기로 가져올게요. 먼저 모델 제공자를 연결해 주세요.'
                : '연결한 제공자의 모델 중 하나를 기본으로 선택해 주세요. 대화마다 다른 모델을 쓸 수도 있어요.'}</p>
              {setupLink}
            </div>
          </ConversationStart>
        : <ConversationStart title="무엇부터 이야기할까요?" mark={<PresenceAvatar ghostId={ghost.id} state={presence} size={72}/>}
            drafts={conversationSuggestions} locked={Boolean(draft)}
            onChoose={prompt => { setDraft(current => current || prompt); inputRef.current?.focus({ preventScroll: true }); }}>
            {ghost.isDefault && !projectId && !workspacePane && !setup && !pending.length && !draft && !savedDraft && <ConversationBrief state={state} now={now}/>}
          </ConversationStart>)}
      {loading && <SkeletonChat label="대화 기록을 읽는 중"/>}
      {conversationId && page.before && <div className="grid justify-items-center">
        <button type="button" className="link-quiet" disabled={olderLoading} onClick={loadOlder}>{olderLoading ? '불러오는 중…' : '이전 메시지'}</button>
      </div>}
      <Transcript direct messages={page.messages} speaker={speaker} extras={extras} delivered={outbox.delivered}
        continuation={{ live, ghostId: ghost.id, ghostName: ghost.name, outgoing }}
        onQuote={readOnly ? undefined : text => { setDraft(current => `${current.trim() ? `${current.trimEnd()}\n\n` : ''}${quoteForReply(text)}`); inputRef.current?.focus(); }}
        onReuse={readOnly ? undefined : text => { setDraft(text); inputRef.current?.focus(); }}
        onUiSubmit={message => !readOnly && message.conversationId === conversationId ? async (text, requestId) => {
          await client.send({ type: 'message.send', conversationId: message.conversationId, text }, requestId);
        } : undefined}/>
    </Conversation>
    {showDock && <aside id={dockId} className="chat-dock" aria-label="활동"
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closeDock(); } }}>
      <header className="chat-dock__head">
        <h2>활동</h2>
        <div className="chat-tools"><DutySwitch state={state}/>{agenda}
          <button type="button" className="chat-tool" aria-label="확인 필요만 보기" title="확인 필요만 보기" aria-pressed={attentionOnly}
            onClick={() => setAttentionOnly(value => !value)}><ListFilter aria-hidden="true"/></button>
        </div>
      </header>
      <a className="ghost-row chat-dock__all-work" data-size="menu" href="#/work">전체 활동<ArrowRight size={13} className="ml-auto" aria-hidden="true"/></a>
      <div className="chat-dock__body">
        <ActivityIsland state={state} navigate={path => { setDockOpen(false); navigate(path); }} inline attentionOnly={attentionOnly}/>
        {activities.length > 0 && <h3 className="chat-dock__history">이 대화의 기록</h3>}
        {!attentionOnly && activities.length === 0 && <p>이 대화에서 끝난 일이 없습니다.</p>}
        {activities.map((work, index) => {
          const date = new Date(work.updatedAt);
          const day = date.toDateString();
          const previous = activities[index - 1];
          const label = day === today ? '오늘' : day === yesterday.toDateString() ? '어제' : date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
          const status = workGlyph(work.state, waiting.has(work.id));
          return <Fragment key={work.id}>
            {(!previous || new Date(previous.updatedAt).toDateString() !== day) && <h3>{label}</h3>}
            <button type="button" className="chat-dock__entry" onClick={() => {
              setDockOpen(false);
              returnFocus.current = dockTrigger.current;
              openThread(work.id);
            }}>
              <span className="chat-dock__copy">
                <strong>{work.title}</strong>
                <small><span data-attention={status === 'attention' || status === 'blocked' || undefined}>{glyphLabel[status]}</span>
                  {' · '}{work.result?.summary || work.brief}</small>
              </span>
              <span className="chat-dock__glyph"><StateGlyph state={status} size={16}/></span>
            </button>
          </Fragment>;
        })}
      </div>
    </aside>}
    {paneOpen && conversationId && <aside className="browser-pane" aria-label="브라우저 화면" tabIndex={-1} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      closeBrowser();
    }}>
      <header className="chat-pane__head">
        <div className="chat-pane__identity">
          <Monitor size={16} aria-hidden="true"/>
          <h2>{activeHandoff ? '브라우저 직접 조작' : '브라우저'}</h2>
        </div>
        {!activeHandoff && browserSession && <span className="browser-pane__engine">Chromium</span>}
        <button type="button" className="shell-icon-button" aria-label="브라우저 화면 닫기" title="닫기" onClick={closeBrowser}><X aria-hidden="true"/></button>
      </header>
      <div className="browser-pane__body" data-handoff={activeHandoff ? '' : undefined}>
        {activeHandoff
          ? <DecisionCard key={activeHandoff.id} decision={activeHandoff} ghostName={names.get(activeHandoff.ghostId) ?? ghost.name}
              workTitle={state.works.find(item => item.id === activeHandoff.workId)?.title}
              onOpenWork={openThread} onResolved={closeBrowser} autoFocus/>
          : <BrowserWorkspace key={conversationId} conversationId={conversationId} live={Boolean(browserSession)}/>}
      </div>
    </aside>}
    {panelId && <ThreadPanel key={panelId} workId={panelId} state={state} closing={panelClosing} onClosed={() => setPanelId(null)}
      onClose={closeThread} onOpenThread={openThread} onOpenPage={openWork}/>}
  </div></OpenWorkProvider>;
}

/** Work threads belonging to the displayed conversation (or the Ghost's legacy unscoped view). */
function Threads({ works, waiting, now, onOpenWork, onOpenAll }: {
  works: Work[];
  waiting: ReadonlySet<string>;
  now: number;
  onOpenWork(id: string): void;
  onOpenAll(): void;
}) {
  const [open, setOpen] = useState(false);
  const live = works.filter(work => !TERMINAL_WORK_STATES.includes(work.state)).sort((a, b) => b.updatedAt - a.updatedAt);
  const settled = works.filter(work => TERMINAL_WORK_STATES.includes(work.state)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  const row = (work: Work) => <Row key={work.id} size="menu" className="w-full" onClick={go(() => onOpenWork(work.id))}>
    <StateGlyph state={workGlyph(work.state, waiting.has(work.id))} size={15}/>
    <span className="min-w-0 flex-1 truncate">{work.title}</span>
    <time className="shrink-0 text-micro text-ink-3 tabular">{relativeTime(work.updatedAt, now)}</time>
  </Row>;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="chat-tool" data-live={live.length > 0 || undefined} aria-label={`스레드${live.length ? `, 진행 중 ${live.length}` : ''}`} title="스레드">
        <GitBranch aria-hidden="true"/>{live.length > 0 && <span className="tabular" aria-hidden="true">{live.length}</span>}
      </button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label="스레드" className="grid w-80 gap-0.5 p-1.5">
      <div className="max-h-[60dvh] overflow-y-auto">
        {live.length > 0 && <p className="menu-heading">진행 중</p>}
        {live.map(row)}
        {settled.length > 0 && <p className="menu-heading">끝난 일</p>}
        {settled.map(row)}
        {!live.length && !settled.length && <p className="m-0 px-2 py-3 text-caption text-ink-3">아직 스레드 없음</p>}
      </div>
      <Row size="menu" className="mt-1 border-t border-line pt-1" onClick={go(onOpenAll)}>전체 활동<ArrowRight size={13} className="ml-auto" aria-hidden="true"/></Row>
    </PopoverContent>
  </Popover>;
}

function DirectConversations({ ghost, state, conversations, currentId, projectId, now, navigate, onOpen, onStart }: {
  ghost: Ghost;
  state: State;
  conversations: ConversationRow[];
  currentId: string | null;
  projectId: string | null;
  now: number;
  onOpen(id: string): void;
  navigate(path: string): void;
  onStart(scopeId: string): void;
}) {
  const [open, setOpen] = useState(false);
  const compact = useCompact();
  const currentLabel = useId();
  const [editing, setEditing] = useState(false);
  const current = conversations.find(row => row.id === currentId);
  const canRename = current && current.id !== ghost.directConversationId && ghost.state === 'active' && ghost.deletedAt === null && ghost.isDefault
    && (!projectId || state.scopes.some(scope => scope.id === projectId && scope.state === 'active'));
  const direct = conversations.filter(row => row.scopeId == null);
  const scoped = conversations.filter(row => row.scopeId != null);
  const projects = ghost.state === 'active' && ghost.deletedAt === null ? state.scopes.filter(scope => scope.state === 'active') : [];
  const go = (action: () => void) => () => { setOpen(false); action(); };
  const row = (conversation: ConversationRow) => <Row key={conversation.id} size="menu" aria-current={conversation.id === currentId ? 'page' : undefined}
    className="w-full" onClick={go(() => onOpen(conversation.id))}>
      <span className="min-w-0 flex-1 truncate">{conversation.scopeId != null && `${state.scopes.find(scope => scope.id === conversation.scopeId)?.name ?? '삭제된 프로젝트'} · `}{conversationName(conversation, ghost)}</span>
      <time className="shrink-0 text-micro text-ink-3 tabular">{relativeTime(conversation.lastActivityAt, now)}</time>
  </Row>;
  return <Popover open={open} onOpenChange={next => { setOpen(next); setEditing(false); }}>
    <PopoverTrigger asChild>
      <button type="button" className="chat-switcher" aria-label="대화 목록" aria-describedby={currentLabel} title={current ? conversationName(current, ghost) : '대화 목록'}>
        <span id={currentLabel}>{current ? conversationName(current, ghost, true) : '대화'}</span>
        <ChevronDown size={14} aria-hidden="true"/>
      </button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align={compact ? 'start' : 'end'} aria-label="대화 목록" className="conversation-menu grid w-80 gap-0.5 p-1.5">
      {editing && canRename ? <RenameConversation row={current} ghost={ghost} onCancel={() => setEditing(false)} onSaved={() => setOpen(false)}/> :
      <div className="max-h-[60dvh] overflow-y-auto">
        {ghost.isDefault && ghost.state === 'active' && <div className="conversation-menu__actions">
          <NewConversation navigate={path => { setOpen(false); navigate(path); }}/>
          {canRename && <Button variant="ghost" onClick={() => setEditing(true)}><PencilLine size={14} aria-hidden="true"/>대화 이름 변경</Button>}
        </div>}
        <Row size="menu" className="w-full" asChild><a href="#/conversations" onClick={() => setOpen(false)}>전체 대화 기록<ArrowRight size={13} className="ml-auto" aria-hidden="true"/></a></Row>
        {direct.length > 0 && <><p className="menu-heading">프로젝트 없는 대화</p>{direct.map(row)}</>}
        {scoped.length > 0 && <><p className="menu-heading">프로젝트 대화</p>{scoped.map(row)}</>}
        {current && projectId !== null && state.scopes.some(scope => scope.id === projectId) &&
          <Row size="menu" className="w-full" asChild><a href={`#/scopes/${encodeURIComponent(projectId)}?conversation=${encodeURIComponent(current.id)}`} onClick={() => setOpen(false)}>프로젝트에서 이 대화 열기<ArrowRight size={13} className="ml-auto" aria-hidden="true"/></a></Row>}
        {projects.length > 0 && <><p className="menu-heading">프로젝트에서 새 대화</p>
          {projects.map(scope => <Row key={scope.id} size="menu" className="w-full" onClick={go(() => onStart(scope.id))}>{scope.name}<ArrowRight size={13} className="ml-auto" aria-hidden="true"/></Row>)}
        </>}
      </div>}
    </PopoverContent>
  </Popover>;
}
