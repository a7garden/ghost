import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, Folder, FolderPlus, MessageSquarePlus } from 'lucide-react';
import { Button, InlineError, Page, PageHeader, SkeletonText } from '../ui';
import { usePaneWidth } from '../ui/adaptive';
import type { Ghost, PageSummary, Scope, State } from '@ghost/contract';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { routeLabels } from '../uiText';
import { absoluteTime, relativeTime, useNow } from './time';
import { visibleGhosts } from './ghostState';
import { decisionHeading } from './decisionText';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { WorkDispatch } from './WorkBrief';
import { DocumentIndex } from '../components/projects/DocumentIndex';
import { ProjectBar } from '../components/projects/ProjectBar';
import { ProjectWork } from '../components/projects/ProjectWork';
import { StateGlyph, glyphLabel, type GlyphState } from '../components/agent';
import { ScopeEditor } from './ScopeEditor';
import { conversationName, GhostChat } from './GhostChat';
import { ProjectSettings, settingsParts } from './ProjectSettings';
import { scopeDigests, type ScopeDigest } from './scopeState';
import { ProjectWorkspace } from './ProjectWorkspace';
import { workbenchPath } from './workbenchRoute';
import './scopes.css';
import './Project.css';

const PageEditor = lazy(() => import('./PageEditor'));

/** The view ids a project address may carry; the machinery lives under 설정, and 결정 became part of 맡긴 일. */
function tabOf(view: string | undefined, fallback: string): string {
  if (view === 'decisions') return 'work';
  if (view === 'settings' || settingsParts.some(part => part.id === view)) return 'settings';
  return ['conversation', 'work', 'documents'].includes(view ?? '') ? view! : fallback;
}

/** The row's state mark follows the subject it names; an empty project stays empty instead of borrowing "queued". */
function rowMark(scope: Scope, digest: ScopeDigest | undefined): GlyphState | 'idle' {
  if (digest?.decision) return 'attention';
  if (scope.state === 'paused') return 'waiting';
  if (digest?.liveWork) return digest.liveWork.state;
  return digest?.settledWork ? digest.settledWork.state : 'idle';
}

/** What a project row offers as its next step: its own oldest owner decision, else newest live Work, else newest result. */
function rowNext(state: State, digest: ScopeDigest | undefined): { term: string; title: string; path: string; at: number } | null {
  if (digest?.decision) return { term: '확인 필요', title: decisionHeading(digest.decision, state), path: `/inbox?decision=${encodeURIComponent(digest.decision.id)}`, at: digest.decision.createdAt };
  if (digest?.liveWork) return { term: glyphLabel[digest.liveWork.state], title: digest.liveWork.title, path: `/work/${encodeURIComponent(digest.liveWork.id)}`, at: digest.liveWork.updatedAt };
  if (digest?.settledWork) return { term: '끝난 일', title: digest.settledWork.title, path: `/work/${encodeURIComponent(digest.settledWork.id)}`, at: digest.settledWork.endedAt ?? digest.settledWork.updatedAt };
  return null;
}

export function ScopesView({ selectedScope, onSelectScope, createRequested, onCreateClosed, navigate, section, onSectionChange, agent, projectConversation, codingByDefault,
  detached, windowTabId, conversationId, requestedGhostId, newChatRequested, onConversationChange }: {
  selectedScope?: string; onSelectScope?(id: string): void; createRequested?: boolean; onCreateClosed?(): void;
  navigate(path: string): void; section?: string; onSectionChange?(section: string): void;
  conversationId: string | null; requestedGhostId: string | null; newChatRequested: boolean;
  onConversationChange(id: string | null): void;
  agent?: ReactNode;
  projectConversation?(sessionId: string | null, onOpen: (id: string) => void, folderHost?: HTMLDivElement | null): ReactNode;
  codingByDefault?: boolean;
  detached?: boolean;
  windowTabId?: string;
}) {
  const { store, client } = useHost();
  const { state } = useHostState(store);
  const scopes = state?.scopes ?? [];
  const scope = scopes.find(item => item.id === selectedScope);
  const ghosts = visibleGhosts(state?.ghosts ?? []).filter(ghost => ghost.state === 'active');
  const mainGhost = ghosts.find(ghost => ghost.isDefault);
  const [creating, setCreating] = useState(Boolean(createRequested));
  const [search, setSearch] = useState(''), [pages, setPages] = useState<PageSummary[]>([]);
  const [pagesLoading, setPagesLoading] = useState(true), [listError, setListError] = useState(''), [reload, setReload] = useState(0);
  type DocumentOpening = { scopeId: string; pageId: string | null; trigger: HTMLButtonElement; key: number };
  const [open, setOpen] = useState<DocumentOpening>();
  const [defaultPage, setDefaultPage] = useState<{ vaultPath: string; id?: string }>();
  const [savedPageId, setSavedPageId] = useState<string>();
  const [autoDirty, setAutoDirty] = useState(false);
  const [indexOnly, setIndexOnly] = useState(false);
  const [handoff, setHandoff] = useState<{ trigger: HTMLButtonElement; originId: string | null } | null>(null);
  const [discard, setDiscard] = useState<DocumentOpening | { leave(): void }>();
  const index = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const restoreIndex = useRef<{ trigger?: HTMLButtonElement; scrollTop?: number } | undefined>(undefined);
  const indexScroll = useRef(0);
  const documentKey = useRef(0);
  const dispatch = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
  const [launchFolderHost, setLaunchFolderHost] = useState<HTMLDivElement | null>(null);
  const [workspacePickerHost, setWorkspacePickerHost] = useState<HTMLDivElement | null>(null);
  const wide = usePaneWidth(body, Boolean(scope && state && !creating)) >= 848;
  const focusedConversation = useRef<string | null>(null);
  const focusedCodingSession = useRef<string | null>(null);
  const now = useNow();
  const active = agent ? 'agent' : tabOf(section, 'conversation');
  const opened = open && open.scopeId === scope?.id ? open : undefined;
  const automaticId = (wide && !indexOnly || autoDirty) && !opened && defaultPage?.vaultPath === scope?.vaultPath ? defaultPage?.id : undefined;
  const editorPageId = opened ? opened.pageId : automaticId;
  const activePageId = editorPageId ?? savedPageId ?? null;
  const documentDetail = active === 'documents' && !wide && editorPageId !== undefined;
  const select = (id: string) => onSelectScope ? onSelectScope(id) : navigate(id ? `/scopes/${encodeURIComponent(id)}` : '/scopes');
  const leaveEditor = (leave: () => void) => {
    if (active === 'documents' && dirty.current) setDiscard({ leave });
    else leave();
  };
  const changeSection = (id: string) => {
    if (id === 'conversation') {
      if (active !== 'conversation') leaveEditor(() => {
        if (codingByDefault) select(scope!.id);
        else onConversationChange(focusedConversation.current);
      });
      return;
    }
    if (id === 'documents' && active === id) return;
    leaveEditor(() => {
      if (onSectionChange) onSectionChange(id);
      else navigate(`/scopes/${encodeURIComponent(scope!.id)}?view=${id}`);
    });
  };
  const applyOpening = (next: DocumentOpening) => {
    if (next.pageId !== null && scope?.vaultPath) setDefaultPage({ vaultPath: scope.vaultPath, id: next.pageId });
    dirty.current = false;
    setAutoDirty(false);
    setSavedPageId(undefined);
    setOpen(next);
  };
  const openPage = (pageId: string | null, trigger: HTMLButtonElement) => {
    if (!scope) return;
    if (editorPageId !== undefined && activePageId === pageId) {
      body.current?.querySelector<HTMLElement>('.doc-pane[tabindex]')?.focus({ preventScroll: true });
      return;
    }
    if (editorPageId === undefined) indexScroll.current = body.current?.scrollTop ?? 0;
    const next = { scopeId: scope.id, pageId, trigger, key: ++documentKey.current };
    if (editorPageId !== undefined && dirty.current) setDiscard(next);
    else applyOpening(next);
  };
  const closeEditor = () => {
    dirty.current = false;
    restoreIndex.current = { trigger: opened?.trigger ?? index.current?.querySelector<HTMLButtonElement>('.doc__row[aria-current="true"]') ?? undefined,
      scrollTop: wide ? undefined : indexScroll.current };
    if (wide) setIndexOnly(true);
    setAutoDirty(false);
    setSavedPageId(undefined);
    setOpen(undefined);
  };
  useLayoutEffect(() => {
    if (documentDetail && body.current) body.current.scrollTop = 0;
    const restore = restoreIndex.current;
    if (!documentDetail && restore) {
      restoreIndex.current = undefined;
      if (body.current && restore.scrollTop !== undefined) body.current.scrollTop = restore.scrollTop;
      const { trigger } = restore;
      const target = trigger?.isConnected ? trigger : index.current?.querySelector<HTMLElement>('input, button');
      target?.focus({ preventScroll: true });
    }
  }, [documentDetail, editorPageId]);
  useEffect(() => {
    if (active === 'documents' && scope?.vaultPath) return;
    dirty.current = false;
    setAutoDirty(false);
    setSavedPageId(undefined);
    setOpen(undefined);
    setDiscard(undefined);
    setIndexOnly(false);
  }, [active, scope?.vaultPath]);
  useEffect(() => { if (createRequested) setCreating(true); }, [createRequested]);
  useEffect(() => {
    setListError('');
    const vaultPath = scope?.vaultPath;
    if (!scope || !vaultPath || creating || active !== 'documents') {
      setPages([]); setPagesLoading(true);
      return;
    }
    let alive = true;
    setPagesLoading(true);
    const query = search.trim();
    const timer = setTimeout(() => {
      client.pages(scope.id, query || undefined).then(items => {
        if (!alive) return;
        setPages(items);
        if (!query) setDefaultPage(previous => {
          const last = previous?.vaultPath === vaultPath ? previous.id : undefined;
          return { vaultPath, id: items.find(item => item.pageId === last)?.pageId ?? items[0]?.pageId };
        });
      }).catch(reason => { if (alive) setListError(reason instanceof Error ? reason.message : '문서 목록을 불러오지 못했습니다.'); })
        .finally(() => { if (alive) setPagesLoading(false); });
    }, query ? 250 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [scope?.id, scope?.vaultPath, search, reload, client, creating, active]);
  const closeCreate = () => { setCreating(false); onCreateClosed?.(); };
  if (creating) return <Page width="reading"><PageHeader title="새 프로젝트"/><ScopeEditor onClose={closeCreate} onSaved={id => { setCreating(false); select(id); }}/></Page>;
  if (selectedScope && !scope) return <Page width="reading"><PageHeader title="프로젝트를 찾을 수 없습니다"/><Button variant="outline" onClick={() => select('')}>프로젝트 목록</Button></Page>;
  if (detached && !windowTabId) return <Page width="reading"><PageHeader title="이 창에서 프로젝트를 열 수 없습니다"/></Page>;
  if (scope && state) {
    const scopePath = `/scopes/${encodeURIComponent(scope.id)}`;
    const conversations = state.conversations.filter(row => row.kind === 'direct' && row.scopeId === scope.id)
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt || b.createdAt - a.createdAt);
    const requested = conversations.find(row => row.id === conversationId);
    const knownConversation = conversationId === null || state.conversations.some(row => row.id === conversationId);
    const starter = requestedGhostId === null ? mainGhost : ghosts.find(ghost => ghost.id === requestedGhostId);
    const requestDraft = newChatRequested && conversationId === null;
    // A command response can reach the UI before its ledger event. Hold the address and wait for the record.
    const routeError = !knownConversation ? '이 대화를 아직 열 수 없습니다.'
      : conversationId !== null && (!requested || (requestedGhostId !== null && requested.ghostId !== requestedGhostId))
        ? '이 프로젝트에서 해당 대화를 찾을 수 없습니다.'
        : requestedGhostId !== null && conversationId === null && (!requestDraft || !starter)
          ? '선택한 Ghost로 새 대화를 시작할 수 없습니다.' : null;
    const canHandoff = ghosts.length > 0 && scope.state !== 'paused';
    const openHandoff = (trigger: HTMLButtonElement) => {
      if (handoff) dispatch.current?.querySelector('select')?.focus();
      else setHandoff({ trigger, originId: active === 'conversation' ? conversations.find(row => row.id === focusedConversation.current)?.id ?? null : null });
    };
    const closeHandoff = () => {
      setHandoff(null);
      requestAnimationFrame(() => handoff?.trigger.focus());
    };
    const tabs = [{ id: 'conversation', label: '대화' }, { id: 'work', label: '맡긴 일' }];
    const editor = editorPageId !== undefined && <Suspense fallback={<section className="doc-pane" aria-label="문서">
      {!wide && <div className="doc-pane__bar"><Button variant="ghost" size="sm" onClick={closeEditor}>문서 목록</Button></div>}
      <SkeletonText label="편집기를 불러오는 중…" lines={6}/>
    </section>}>
      <PageEditor key={`${scope.id}:${editorPageId ?? 'new'}:${opened?.key ?? 0}`} scopeId={scope.id} pageId={editorPageId} onClose={closeEditor}
        autoFocus={Boolean(opened)}
        onSaved={id => {
          if (scope.vaultPath) setDefaultPage({ vaultPath: scope.vaultPath, id });
          if (editorPageId === null) setSavedPageId(id);
          setReload(value => value + 1);
        }}
        onDirtyChange={value => { dirty.current = value; if (!opened) setAutoDirty(value); }}/>
    </Suspense>;
    return <div className="project" data-view={active} data-handoff={Boolean(handoff) || undefined} data-doc-detail={documentDetail || undefined}>
      {!agent && <ProjectBar scope={scope}
        tabs={tabs} active={active} onTab={changeSection} toolsRef={setToolsHost} workspacePickerRef={setWorkspacePickerHost} launchFolderRef={setLaunchFolderHost}
        detached={detached} canHandoff={canHandoff} onHandoff={openHandoff} onManage={() => changeSection('settings')}
        onUpdate={async patch => { await client.send({ type: 'scope.update', scopeId: scope.id, ...patch }); }}/>}
      <div className="project__body" ref={body}>
        {handoff && <div ref={dispatch} className="project__page project__dispatch">
          <WorkDispatch ghosts={ghosts} defaultGhostId={conversations.find(row => row.id === handoff.originId)?.ghostId ?? mainGhost?.id ?? ''} hasProjects initialScopeId={scope.id}
            originId={handoff.originId ?? undefined}
            onClose={closeHandoff} onCreated={id => { setHandoff(null); navigate(`/work/${encodeURIComponent(id)}`); }}/>
        </div>}
        {codingByDefault && projectConversation && <ProjectWorkspace scopeId={`coding:${scope.id}`} active={active === 'conversation'}
          conversations={[]} routeConversationId={null} requestDraft={false} pickerHost={null} singlePaneMenuHost={() => workspacePickerHost} allowWindows={false} emptyPaneLabel="새 에이전트"
          onActivate={action => leaveEditor(action)} onConversationChange={() => {}} focusedConversationRef={focusedCodingSession}
          renderPane={(pane, focused, visible, bind) => projectConversation(pane.conversationId, bind, focused && visible ? launchFolderHost : null)}/>}
        {active === 'conversation' && routeError && <div className="project__page project-empty project-empty--action">
          <p role="status">{routeError}</p><Button variant="outline" onClick={() => navigate(scopePath)}>프로젝트 대화 열기</Button>
        </div>}
        {!codingByDefault && <ProjectWorkspace scopeId={scope.id} active={active === 'conversation' && !routeError} pickerHost={workspacePickerHost} windowTabId={windowTabId}
          singlePaneMenuHost={pane => pane.conversationId?.startsWith('coding:') ? workspacePickerHost : null}
          conversations={conversations.map(row => {
            const owner = state.ghosts.find(item => item.id === row.ghostId);
            const ghost = owner?.name ?? 'Ghost';
            const title = conversationName(row, owner);
            return { id: row.id, label: `${ghost} · ${title}`, title, ghost };
          })}
          routeConversationId={routeError ? null : requested?.id ?? null} requestDraft={!routeError && requestDraft}
          onActivate={action => leaveEditor(action)} onConversationChange={onConversationChange} focusedConversationRef={focusedConversation}
          renderPane={(pane, focused, visible, bindConversation) => {
            const codingId = pane.conversationId?.startsWith('coding:') ? pane.conversationId.slice('coding:'.length) : null;
            if (projectConversation && (codingId || (pane.conversationId === null && !requestDraft))) {
              return projectConversation(codingId, id => bindConversation(`coding:${id}`), detached ? undefined : focused && visible ? launchFolderHost : null);
            }
            const current = conversations.find(row => row.id === pane.conversationId);
            const owner = state.ghosts.find(item => item.id === current?.ghostId);
            if (current && owner) return <GhostChat key={current.id} ghost={owner} state={state} conversationId={current.id}
              threadId={null} navigate={navigate} toolsHost={focused ? toolsHost : null} workspacePane={{ focused }}/>;
            const preselected = requestDraft && focused ? starter : mainGhost;
            const lockedGhostId = requestDraft && focused ? requestedGhostId : null;
            return <ProjectConversationStart key={`${pane.conversationId ?? 'draft'}:${lockedGhostId ?? ''}`}
              scope={scope} ghosts={ghosts} initialGhostId={preselected?.id} lockGhost={lockedGhostId !== null} unavailable={pane.conversationId !== null}
              conversations={conversations} onOpen={bindConversation}/>;
          }}/>}
        {active === 'work' && <div className="project__page ghost-widget-container"><ProjectWork state={state} scope={scope} now={now} navigate={navigate}/></div>}
        {agent}
        {active === 'documents' && (scope.vaultPath
          ? <div className="project__page project__page--docs" data-split={wide && editorPageId !== undefined || undefined}>
            <div ref={index} hidden={documentDetail}>
              <DocumentIndex pages={pages} search={search} onSearch={setSearch} loading={pagesLoading} error={listError}
                activeId={activePageId} onOpen={openPage} onCreate={trigger => openPage(null, trigger)}/>
            </div>
            {editor}
          </div>
          : <div className="project__page"><div className="project-empty project-empty--action"><p>문서 금고가 지정되지 않았습니다.</p><Button variant="outline" size="sm" onClick={() => changeSection('settings')}>금고 경로 설정</Button></div></div>)}
        {active === 'settings' && <div className="project__page"><ProjectSettings scope={scope} part={section ?? 'settings'} onPart={changeSection} navigate={navigate} onDeleted={() => select('')}/></div>}
      </div>
      {discard && <ConfirmDialog title="저장하지 않은 변경" confirmLabel={'leave' in discard ? '버리고 이동' : '버리고 열기'}
        onConfirm={() => { if ('leave' in discard) { dirty.current = false; discard.leave(); } else applyOpening(discard); }}
        onClose={() => setDiscard(undefined)}>
        {'leave' in discard ? '문서에 저장하지 않은 변경이 있습니다. 버리고 이동할까요?' : '열려 있는 문서에 저장하지 않은 변경이 있습니다. 버리고 다른 문서를 열까요?'}
      </ConfirmDialog>}
    </div>;
  }
  const digests = state ? scopeDigests(state) : undefined;
  const ranked = scopes
    .map(item => {
      const digest = digests?.get(item.id);
      return { item, mark: rowMark(item, digest), next: state ? rowNext(state, digest) : null,
        waiting: digest?.waiting ?? 0, live: digest?.live ?? 0 };
    })
    .sort((a, b) => b.waiting - a.waiting || b.live - a.live || b.item.updatedAt - a.item.updatedAt);
  return <Page className="ghost-widget-container"><PageHeader title={routeLabels.scopes} actions={<Button disabled={!state} onClick={() => setCreating(true)}><FolderPlus size={16}/>새 프로젝트</Button>}/>
    {scopes.length ? <ul className="project-directory ghost-widget-grid">{ranked.map(({ item, mark, next }) => <li key={item.id} className="ghost-widget ghost-widget--compact">
      <button type="button" className="project-item" onClick={() => select(item.id)}>
        <span className="project-item__mark" aria-hidden="true">{mark === 'idle' ? <Folder size={16}/> : <StateGlyph state={mark}/>}</span>
        <span className="project-item__copy"><span className="project-item__title">{item.name}</span>{item.state === 'paused' && <span className="project-item__meta">멈춤</span>}</span>
      </button>
      {next && <div className="project-directory__next">
        <a className="project-directory__link" href={`#${next.path}`}>
          <span className="project-directory__term">{next.term}</span><span className="project-directory__subject">{next.title}</span>
        </a>
        <time dateTime={new Date(next.at).toISOString()} title={absoluteTime(next.at)}>{relativeTime(next.at, now)}</time>
      </div>}
    </li>)}</ul> : state && <p className="ghost-widget project-directory__empty project-empty">등록된 프로젝트가 없습니다.</p>}
    {state && <div className="project-directory__footer"><Button asChild variant="ghost" size="sm"><a href={`#${workbenchPath(null)}`}>프로젝트 없는 에이전트</a></Button></div>}
  </Page>;
}

function ProjectConversationStart({ scope, ghosts, initialGhostId, lockGhost, unavailable, conversations, onOpen }: {
  scope: Scope; ghosts: readonly Ghost[]; initialGhostId?: string; lockGhost: boolean; unavailable: boolean;
  conversations: State['conversations']; onOpen(id: string): void;
}) {
  const { client, store } = useHost();
  const [ghostId, setGhostId] = useState(initialGhostId ?? '');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState('');
  const attempt = useRef<{ ghostId: string; requestId: string } | null>(null);
  const inFlight = useRef(false);
  const selected = ghosts.find(ghost => ghost.id === ghostId);
  const createdRow = conversations.find(row => row.id === created && row.ghostId === attempt.current?.ghostId);
  const finish = useEffectEvent((id: string) => onOpen(id));
  useEffect(() => { if (createdRow) finish(createdRow.id); }, [createdRow?.id]);

  async function start() {
    if (!selected || inFlight.current || created || scope.state === 'paused') return;
    const previous = attempt.current;
    const request = previous?.ghostId === selected.id ? previous : { ghostId: selected.id, requestId: crypto.randomUUID() };
    attempt.current = request;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { conversationId: id } = await client.send<{ conversationId: string }>({
        type: 'conversation.create', ghostId: selected.id, scopeId: scope.id,
      }, request.requestId);
      setCreated(id);
      if (!store.get().state?.conversations.some(row => row.id === id)) store.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '대화를 시작하지 못했습니다.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const recent = conversations[0];
  const recentGhost = ghosts.find(ghost => ghost.id === recent?.ghostId);
  const locked = busy || created !== null;
  return <div className="project-workspace-start">
    <div className="project-workspace-start__title">
      <MessageSquarePlus size={22} aria-hidden="true"/>
      <h2>{unavailable ? '이 대화를 열 수 없습니다' : '새 대화'}</h2>
    </div>
    {scope.state === 'paused' ? <p>프로젝트를 재개하면 새 대화를 시작할 수 있습니다.</p>
      : ghosts.length === 0 ? <p>지금 새 대화를 시작할 수 있는 Ghost가 없습니다.</p>
      : <form onSubmit={event => { event.preventDefault(); void start(); }}>
        <label>대화할 Ghost<span className="project-workspace-start__recipient">
          <select value={selected?.id ?? ''} disabled={lockGhost || locked} onChange={event => setGhostId(event.target.value)}>
            {!selected && <option value="" disabled>Ghost 선택</option>}
            {ghosts.map(ghost => <option key={ghost.id} value={ghost.id}>{ghost.name}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden="true"/>
        </span></label>
        {error && <InlineError>{error}</InlineError>}
        <Button type="submit" disabled={!selected || locked}>{locked ? '대화 여는 중…' : '대화 시작'}<ArrowRight size={15} aria-hidden="true"/></Button>
      </form>}
    {recent && <button type="button" className="project-workspace-start__recent" disabled={locked} onClick={() => onOpen(recent.id)}>
      <span><small>최근 대화 열기</small><strong>{conversationName(recent, recentGhost)}</strong></span><ArrowRight size={16} aria-hidden="true"/>
    </button>}
  </div>;
}
