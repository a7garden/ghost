import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { ChevronRight, Pencil, Play, Square } from 'lucide-react';
import { Button, Page, InlineError, SkeletonChat, SkeletonDetail } from '../ui';
import type { CodingRun, Effect, Message, State, Verdict, Work, WorkDetail as WorkDetailData } from '@ghost/contract';
import { LifecycleTrack, StateGlyph, glyphLabel, workGlyph, type GlyphState } from '../components/agent';
import { DotAvatar } from '../components/DotAvatar';
import { GhostRunLabel, LiveReply, Transcript, endsInGhostRun } from '../components/TranscriptMessage';
import { ArtifactPreview } from '../components/ArtifactPreview';
import { InlineText, MessageBody } from '../components/MessageBody';
import { DecisionCard } from './Decision';
import { handedOver, liveWork, pendingDecisions, toneFor } from './ghostState';
import { useConversationFeed } from './conversationFeed';
import { absoluteTime, relativeTime, useNow } from './time';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { useCompact } from '../ui/adaptive';
import { hostStatus } from './hostStatus';
import { HostError } from '../host/client';
import { uiTerms } from '../uiText';
import { executionLabel } from './activity-config';
import { readVerdict, workReason } from './workText';
import { ProjectChips } from '../components/composer/ProjectMentions';
import { CancelWorkDialog } from './WorkViews';
import { fromLocalInput, toLocalInput } from './Schedules';
import { WorkCriteriaField, WorkDeadlineField, workWriteError } from './WorkBrief';
import { embeddedSessionPath } from './CodingSessionModel';
import { workbenchSessionPath } from './workbenchRoute';
import './Work.css';

const effectGlyph: Record<Effect['state'], GlyphState> = { pending: 'running', done: 'done', unknown: 'blocked', denied: 'cancelled' };
const effectLabel: Record<Effect['state'], string> = { pending: '실행 중', done: '완료', unknown: '결과 미확정', denied: '거부됨' };
const codingRunGlyph: Record<CodingRun['state'], GlyphState> = { preparing: 'queued', starting: 'queued', working: 'running', blocked: 'attention', settled: 'done', stalled: 'waiting', lost: 'failed', uncertain: 'blocked', closed: 'cancelled' };
const codingRunLabel: Record<CodingRun['state'], string> = { preparing: '준비 중', starting: '시작 중', working: '작업 중', blocked: '입력 필요', settled: '완료', stalled: '멈춤', lost: '연결 끊김', uncertain: '결과 미확정', closed: '종료' };
const verdictText: Record<Verdict['outcome'], string> = { pass: '통과', revise: '수정 지시', fail: '미달' };

/** 맡긴 일 detail: where it stands, what waits on the owner, the brief and result, and how it got there. */
type WorkDetailProps = { state: State; workId: string; navigate(path: string): void };

export function WorkDetail(props: WorkDetailProps) {
  return <WorkDetailPage key={props.workId} {...props}/>;
}

function WorkDetailPage({ state, workId, navigate }: WorkDetailProps) {
  const { store, client } = useHost();
  const now = useNow();
  const [detail, setDetail] = useState<WorkDetailData | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  /** The last read failed for another reason than not-found: the previous detail stays on screen. */
  const [loadError, setLoadError] = useState('');
  const [reloading, setReloading] = useState(false);
  const [draft, setDraft] = useState<Work | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const editFormId = useId();
  const editForm = useRef<HTMLFormElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const [cancellingWorkId, setCancellingWorkId] = useState<string | null>(null);
  const ghostName = (id: string) => state.ghosts.find(ghost => ghost.id === id)?.name ?? 'Ghost';
  const { connection, offlineSince } = useHostState(store);
  const compact = useCompact();
  const pendingRef = useRef<HTMLElement>(null);

  const reload = useCallback(async () => {
    try {
      const next = await client.work(workId);
      setDetail(next); setNotFound(false); setLoadError('');
    } catch (e) {
      // Only the host saying the Work is gone means gone; a dropped connection is not.
      if (e instanceof HostError && e.code === 'not_found') { setNotFound(true); setLoadError(''); }
      else setLoadError(e instanceof Error ? e.message : '맡긴 일을 읽지 못했습니다.');
    }
  }, [client, workId]);
  const retry = () => { setReloading(true); void reload().finally(() => setReloading(false)); };

  useEffect(() => { setDetail(null); setNotFound(false); setLoadError(''); void reload(); }, [reload]);
  // Ledger events carry the whole row; refetch the detail bundle when anything in this tree changes.
  useEffect(() => store.onLedgerEvent(event => {
    if (!detail) return;
    const tree = new Set([workId, ...detail.ancestors.map(row => row.id), ...detail.children.map(row => row.id)]);
    const data = event.data;
    const affected = data.type === 'work' && 'work' in data ? data.work.id
      : data.type === 'effect' && 'effect' in data ? data.effect.workId
        : data.type === 'decision' && 'decision' in data ? data.decision.workId : null;
    if (affected && tree.has(affected)) void reload();
  }), [store, detail, workId, reload]);

  const run = (fn: () => Promise<unknown>) => { setError(''); void fn().then(() => reload()).catch(e => setError(e instanceof Error ? e.message : '요청을 처리하지 못했습니다.')); };

  if (notFound) return <Page className="grid content-start gap-4">
    <div className="calm"><p>맡긴 일을 찾을 수 없습니다. 끝난 지 오래된 일은 목록에서 사라집니다.</p></div>
    <Button variant="outline" className="justify-self-start" onClick={() => navigate('/work')}>{uiTerms.work} 목록</Button>
  </Page>;
  const loadAlert = loadError && <InlineError onRetry={retry} retryLabel="다시 시도" pending={reloading}>맡긴 일을 새로 읽지 못했습니다 · {loadError}</InlineError>;
  if (!detail && loadAlert) return <Page className="grid content-start gap-4">{loadAlert}</Page>;
  if (!detail) return <Page className="work-detail"><SkeletonDetail label="맡긴 일을 읽는 중…"/></Page>;

  const { work, children, effects, artifacts, ancestors, decisions } = detail;
  const brief = { text: work.brief, scopes: work.scopeReferences ?? [] };
  const pending = decisions.filter(decision => decision.state === 'pending');
  const live = liveWork(work);
  const waitingOnOwner = pending.filter(decision => !handedOver(decision)).length;
  const needsOwner = waitingOnOwner > 0;
  const glyph = workGlyph(work.state, needsOwner);
  const resumable = work.parentId === null && (work.state === 'failed' || work.state === 'blocked');
  const pendingChildIds = new Set(pendingDecisions(state).map(decision => decision.workId));
  // The bar's 확인 필요 points at the cards below; they keep their place at the top of the page.
  const showPending = () => {
    const section = pendingRef.current;
    if (!section) return;
    requestAnimationFrame(() => {
      const warning = section.closest('.shell-sheet')?.querySelector(':scope > .connection-banner');
      section.style.scrollMarginTop = warning ? `${warning.getBoundingClientRect().height + 8}px` : '';
      section.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      section.focus({ preventScroll: true });
    });
  };
  // The quiet first seconds of a drop stay silent here as everywhere else (hostStatus).
  const link = hostStatus(connection, true, offlineSince, Date.now());
  // A result card waiting on the owner already carries the report, its files and the criteria.
  const judging = pending.some(decision => decision.kind === 'accept_result');
  // While a revision runs, the last verdict says why; the result it judged is no longer the answer.
  const revising = live && work.verdict?.outcome === 'revise';
  const verdict = work.verdict ? readVerdict(work.verdict, decisions) : null;
  const criteria = judging ? '' : work.acceptance.criteria.trim();
  const summary = revising ? null : work.result?.summary;
  const hasResult = !judging && Boolean(verdict || summary || (!revising && artifacts.length));
  const reason = workReason(work);
  const reasonLine = reason && <p className="work-head__reason" data-state={work.state}><InlineText text={reason}/></p>;
  const codingRuns = detail.codingRuns ?? [];
  // Only the Mac is named; there the Ghost acts with the owner's own access.
  const hostExecution = work.execution?.kind === 'host' ? work.execution : null;
  const hasRail = Boolean(children.length || effects.length);
  const environment = hostExecution && <span className="work-aside__environment">{executionLabel.host} · {hostExecution.cwd}</span>;

  const openEditor = () => { setSaveError(''); setDraft(work); };
  const closeEditor = () => {
    setDraft(null);
    requestAnimationFrame(() => editTrigger.current?.focus());
  };
  const initialDeadline = draft?.deadlineAt != null ? toLocalInput(draft.deadlineAt) : '';
  const saveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || saving || !live) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const title = text('title'), brief = text('brief'), criteria = text('criteria'), deadline = text('deadline');
    if (!title || !brief) {
      setSaveError(!title ? '제목을 적어 주세요.' : '할 일을 적어 주세요.');
      (form.elements.namedItem(title ? 'brief' : 'title') as HTMLElement | null)?.focus();
      return;
    }
    const deadlineAt = fromLocalInput(deadline);
    if (deadline && deadlineAt === null) { setSaveError('기한을 확인해 주세요.'); return; }
    // Only send fields the owner changed. Keep the live record's checks and reviewer when updating its criteria.
    const change = {
      ...(title !== draft.title.trim() ? { title } : {}),
      ...(brief !== draft.brief.trim() ? { brief } : {}),
      ...(criteria !== draft.acceptance.criteria.trim() ? { acceptance: { ...work.acceptance, criteria } } : {}),
      ...(deadline !== initialDeadline ? { deadlineAt } : {}),
    };
    if (!Object.keys(change).length) { closeEditor(); return; }
    setSaving(true); setSaveError('');
    try {
      await client.send({ type: 'work.update', workId, ...change });
      if (form.isConnected) { await reload(); closeEditor(); }
    } catch (reason) {
      setSaveError(workWriteError(reason, '맡긴 일을 저장하지 못했습니다.'));
    } finally { setSaving(false); }
  };
  const editKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const { target } = event;
    const form = editForm.current;
    if (!form || saving || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || !(target instanceof HTMLElement) || !(form.contains(target) || ('form' in target && target.form === form))) return;
    if (event.key === 'Escape') { event.preventDefault(); closeEditor(); }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); }
    else if (event.key === 'Enter' && target instanceof HTMLInputElement && target.name === 'title') {
      event.preventDefault();
      (form.elements.namedItem('deadline') as HTMLElement | null)?.focus();
    }
  };

  return <Page className="work-detail" onKeyDown={editKeys}>
    <WorkHeader work={work} ancestors={ancestors} glyph={glyph} pending={waitingOnOwner} ghostName={ghostName(work.ghostId)} now={now}
      link={live && link.state !== 'connected' && !link.quiet ? link.label : undefined} navigate={navigate} onPending={showPending}
      onEdit={live && !draft ? openEditor : undefined} editTrigger={editTrigger} onCancel={live && !draft ? () => setCancellingWorkId(work.id) : undefined}
      onResume={resumable && !draft ? () => run(() => client.send({ type: 'work.resume', workId: work.id })) : undefined}
      editor={draft ? {
        title: <input form={editFormId} className="work-brief-field work-brief-field--title" name="title" aria-label="제목" autoFocus
          defaultValue={draft.title} required maxLength={256} readOnly={saving} enterKeyHint="next"/>,
        deadline: <WorkDeadlineField form={editFormId} initial={initialDeadline} busy={saving}/>,
      } : undefined}/>
    {loadAlert}
    {error && <InlineError>{error}</InlineError>}

    <div className="work-body">
      <div className="work-main">
        {live && <LifecycleTrack state={work.state} needsOwner={needsOwner} stageOnly className="work-detail__track"/>}
        {(live || !hasResult) && reasonLine}
        {pending.length > 0 && <section ref={pendingRef} tabIndex={-1} className="work-pending" aria-label="확인 필요">
          {pending.map(decision => <DecisionCard key={decision.id} decision={decision} ghostName={ghostName(decision.ghostId)} workTitle={work.title} onResolved={() => void reload()}/>)}
        </section>}
        {hasResult && <section className="work-section work-result" aria-labelledby="work-result">
          <h2 id="work-result" className="section-title">{uiTerms.workResults}</h2>
          {work.verdict && verdict && <VerdictStamp verdict={work.verdict} judge={verdict.judge} note={verdict.note}/>}
          {summary && <div className="work-result__summary"><MessageBody text={summary}/></div>}
          {!revising && artifacts.length > 0 && <div className="receipt__files">{artifacts.map(artifact => <ArtifactPreview key={artifact.digest} artifact={artifact}/>)}</div>}
          {!live && reasonLine}
        </section>}

        {codingRuns.length > 0 && <section className="work-section" aria-labelledby="work-agent">
          <h2 className="section-title" id="work-agent">에이전트 실행</h2>
          <WorkCodingRuns runs={codingRuns} now={now} scopeId={state.scopes.some(scope => scope.id === work.scopeId) ? work.scopeId : null}/>
        </section>}

        <section className="work-section work-instructions" aria-labelledby="work-brief">
          <h2 id="work-brief" className="section-title">할 일</h2>
          <ProjectChips scopes={brief.scopes}/>
          {draft
            ? <form ref={editForm} id={editFormId} className="work-brief-edit" aria-label="맡긴 일 수정" aria-busy={saving || undefined} onSubmit={saveEdit}>
              <textarea className="work-brief-field work-brief-field--body" name="brief" aria-label="할 일" defaultValue={draft.brief}
                required maxLength={32768} rows={4} readOnly={saving}/>
              <WorkCriteriaField initial={draft.acceptance.criteria} busy={saving}/>
              {!live && <InlineError>이미 끝난 일은 수정할 수 없습니다.</InlineError>}
              {saveError && <InlineError>{saveError}</InlineError>}
              <div className="work-brief-actions">
                <Button type="button" variant="ghost" disabled={saving} onClick={closeEditor}>취소</Button>
                <Button type="submit" disabled={saving || !live}>{saving ? '저장 중…' : '저장'}</Button>
              </div>
            </form>
            : <div className="work-brief"><MessageBody text={brief.text}/></div>}
          {!draft && criteria && <section className="work-instructions__criteria" aria-labelledby="work-criteria">
            <h3 id="work-criteria" className="section-title">완료 기준</h3>
            <MessageBody text={criteria}/>
          </section>}
          {work.activityId && <Button variant="ghost" size="sm" onClick={() => navigate('/settings?tab=activities')}>자동 활동 열기</Button>}
          {!hasRail && environment && <dl className="work-environment">
            <dt>실행 환경</dt><dd>{environment}</dd>
          </dl>}
        </section>

        <WorkConversation work={work} ghostName={ghostName(work.ghostId)} onEdit={live && !draft ? openEditor : undefined}/>
      </div>

      {hasRail && <aside className="work-aside" aria-label="위임과 실행 기록">
        {/* Parents are the trail above the title; only the Work handed on from here is listed. */}
        {children.length > 0 && <AsideSection compact={compact} title="위임">
          <ol className="branch-map">
            {children.map(child => <BranchNode key={child.id} work={child} ghostName={ghostName(child.ghostId)} needsOwner={pendingChildIds.has(child.id)} now={now}
              onOpen={() => navigate(`/work/${encodeURIComponent(child.id)}`)}/>)}
          </ol>
        </AsideSection>}

        {environment && <AsideSection compact={compact} title="실행 환경">{environment}</AsideSection>}

        {effects.length > 0 && <AsideSection compact={compact} title="실행 기록">
          <ol className="timeline">{[...effects].sort((a, b) => a.createdAt - b.createdAt).map(effect =>
            <li key={effect.id} data-state={effect.state}>
              <StateGlyph state={effectGlyph[effect.state]} size={14}/>
              <div className="timeline__copy">
                <span className="timeline__summary">{effect.summary}</span>
                <span className="timeline__meta">
                  {effect.state !== 'done' && <span>{effectLabel[effect.state]}</span>}
                  <time className="tabular" title={absoluteTime(effect.createdAt)}>{relativeTime(effect.endedAt ?? effect.createdAt, now)}</time>
                </span>
                {effect.result && <details className="timeline__result"><summary>출력</summary><pre>{effect.result}</pre></details>}
              </div>
            </li>
          )}</ol>
        </AsideSection>}
      </aside>}
    </div>
    {cancellingWorkId === work.id && <CancelWorkDialog work={work} onCancel={async () => { await client.send({ type: 'work.cancel', workId: work.id }); void reload(); }} onClose={() => setCancellingWorkId(null)}/>}
  </Page>;
}

/** Where the Work stands and what the owner can do, together above the evidence. */
export function WorkHeader({ work, ancestors, glyph, pending, ghostName, now, link, navigate, onPending, onEdit, editTrigger, onCancel, onResume, editor }: {
  work: Work; ancestors: Work[]; glyph: GlyphState; pending: number;
  ghostName: string; now: number;
  /** The host link's label (재연결 중…, 연결 끊김) while what this page shows may be behind the host. */
  link?: string;
  navigate(path: string): void; onPending(): void; onEdit?(): void; onCancel?(): void; onResume?(): void;
  editTrigger?: Ref<HTMLButtonElement>;
  editor?: { title: ReactNode; deadline: ReactNode };
}) {
  const live = liveWork(work);
  const overdue = live && work.deadlineAt !== null && work.deadlineAt < now;
  const verbs = Boolean(onEdit || onCancel || onResume);
  const at = live ? work.createdAt : work.endedAt ?? work.updatedAt;
  return <header className="work-head">
    {ancestors.length > 0 && <nav className="work-head__trail" aria-label="상위 맡긴 일">
      {ancestors.map(ancestor => <span key={ancestor.id}>
        <button type="button" onClick={() => navigate(`/work/${encodeURIComponent(ancestor.id)}`)}>{ancestor.title}</button>
        <ChevronRight size={12} aria-hidden="true"/>
      </span>)}
    </nav>}
    <div className="work-head__line">
      {editor
        ? <><h1 className="sr-only">{work.title}</h1>{editor.title}</>
        : <h1 className="work-detail__title">{work.title}</h1>}
      {verbs && <div className="work-head__actions">
        {onEdit && <Button ref={editTrigger} variant="ghost" onClick={onEdit}><Pencil/>수정</Button>}
        {onCancel && <Button variant="ghost" onClick={onCancel}><Square/>취소</Button>}
        {onResume && <Button onClick={onResume}><Play/>재개</Button>}
      </div>}
    </div>
    <div className="work-bar">
      <div className="work-bar__state">
        {glyph !== 'attention' && <StateGlyph state={glyph} label/>}
        {pending > 0 && <button type="button" className="work-bar__pending" onClick={onPending}>
          <StateGlyph state="attention" label/><span className="tabular">{pending}</span>
        </button>}
        {editor ? editor.deadline : live && work.deadlineAt !== null && <span className="work-bar__due" data-overdue={overdue || undefined}>{overdue ? '기한 지남' : '기한'} {absoluteTime(work.deadlineAt)}</span>}
      </div>
      <div className="work-bar__who">
        <span className="work-head__who"><DotAvatar profileId={work.ghostId} tone={toneFor(work.ghostId)} size={16}/>{ghostName}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={new Date(at).toISOString()} title={absoluteTime(at)}>{relativeTime(at, now)} {live ? '맡김' : '끝남'}</time>
      </div>
      {link && <p className="work-bar__link" role="status">{link} · 마지막 기록 {relativeTime(work.updatedAt, now)}</p>}
    </div>
  </header>;
}

/** Sparse evidence stays beside the work on wide sheets and folds below it on phones. */
function AsideSection({ compact, title, children }: { compact: boolean; title: string; children: ReactNode }) {
  const headingId = useId();
  const heading = <h2 id={headingId} className="section-title">{title}</h2>;
  if (compact) return <details className="work-section work-fold"><summary>{heading}</summary>{children}</details>;
  return <section className="work-section" aria-labelledby={headingId}>{heading}{children}</section>;
}

/** How a result was judged and by whom; what the judge said folds beneath when there is something to say. */
export function VerdictStamp({ verdict, judge, note }: { verdict: Verdict; judge: string; note: string | null }) {
  return <div className="verdict" data-outcome={verdict.outcome}>
    <span aria-hidden="true"><StateGlyph state={verdict.outcome === 'pass' ? 'done' : verdict.outcome === 'fail' ? 'failed' : 'attention'} size={15}/></span>
    <strong>{verdictText[verdict.outcome]}</strong>
    <span>{judge} · {absoluteTime(verdict.at)}</span>
    {note && <details><summary>사유</summary><p>{note}</p></details>}
  </div>;
}

/** One Work handed on from this one: who carries it and where it stands. */
function BranchNode({ work, ghostName, needsOwner, now, onOpen }: { work: Work; ghostName: string; needsOwner: boolean; now: number; onOpen(): void }) {
  const glyph = workGlyph(work.state, needsOwner);
  const at = work.endedAt ?? work.updatedAt;
  return <li className="branch-map__node">
    <button type="button" onClick={onOpen}>
      <span className="branch-map__dot" aria-hidden="true"><StateGlyph state={glyph} size={16}/></span>
      <span className="branch-map__copy"><span>{work.title}</span><small>{ghostName} · {glyphLabel[glyph]}</small></span>
      <time className="work-aside__time" dateTime={new Date(at).toISOString()} title={absoluteTime(at)}>{relativeTime(at, now)}</time>
    </button>
  </li>;
}

/** The coding runs connected to this Work, and where to open them. */
export function WorkCodingRuns({ runs, now, scopeId }: { runs: CodingRun[]; now: number; scopeId?: string | null }) {
  return <ol className="timeline">
    {runs.map(run => {
      const session = !run.pane && run.agent === 'ghost' && run.session.startsWith('ghost:coding-') ? run.session.slice('ghost:'.length) : null;
      return <li key={run.id}>
        <StateGlyph state={codingRunGlyph[run.state]} size={14}/>
        <div className="timeline__copy">
          <span className="timeline__summary">{session ? '코딩 에이전트' : run.agent ?? '에이전트'}{run.branch ? ` · ${run.branch}` : ''}</span>
          <span className="timeline__meta">
            <span>{session && run.state === 'settled' ? '실행 종료' : codingRunLabel[run.state]}</span>
            <span>턴 {run.turn}</span>
            <time className="tabular" title={absoluteTime(run.updatedAt)}>{relativeTime(run.updatedAt, now)}</time>
          </span>
          {session && <Button asChild variant="outline" size="sm">
            <a href={`#${scopeId ? workbenchSessionPath(scopeId, session) : embeddedSessionPath(session)}`}>에이전트 열기</a>
          </Button>}
        </div>
      </li>;
    })}
  </ol>;
}

/** The assignee's conversation, read-only and live while it runs: the owner steers through 수정 and decisions. */
function WorkConversation({ work, ghostName, onEdit }: { work: Work; ghostName: string; onEdit?(): void }) {
  const [open, setOpen] = useState(false);
  if (!work.conversationId) return null;
  return <section className="work-section" aria-labelledby="work-conversation">
    <button type="button" className="work-disclosure" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span aria-hidden="true" className="fold-mark"/><h2 id="work-conversation" className="section-title">작업 대화</h2>
    </button>
    {open && <WorkTranscript conversationId={work.conversationId} ghostId={work.ghostId} ghostName={ghostName} onEdit={onEdit}/>}
  </section>;
}

/**
 * The stream reads as a record, not a chat: the owner's turns hang on a rule at the left, the Ghost's
 * name heads each run of its rows, and tool work folds to one line of what was done. Wide code, tables
 * and tool output scroll inside their own block; the stream itself never scrolls the page sideways.
 */
function WorkTranscript({ conversationId, ghostId, ghostName, onEdit }: { conversationId: string; ghostId: string; ghostName: string; onEdit?(): void }) {
  const { feed, loading, olderLoading, loadOlder, error, setError, reload } = useConversationFeed(conversationId);
  const speaker = (message: Message) => message.role === 'user' ? 'Ghost에게 전달' : message.role === 'tool' ? '도구 기록' : message.role === 'note' ? '기록' : ghostName;
  const running = Boolean(feed.live?.running);
  return <div className="work-transcript">
    {error && <InlineError onRetry={feed.messages.length ? undefined : reload} retryLabel="다시 시도">{error}</InlineError>}
    {feed.before && <div className="grid justify-items-center">
      <button type="button" className="link-quiet" disabled={olderLoading} onClick={() => { setError(''); loadOlder(); }}>{olderLoading ? '불러오는 중…' : '이전 메시지'}</button>
    </div>}
    {loading && !feed.messages.length ? <SkeletonChat label="대화 기록을 읽는 중"/>
      : feed.messages.length || running ? <div className="ghost-conversation__messages work-stream">
        <Transcript messages={feed.messages} speaker={speaker} runLabel={ghostName}/>
        {running && !endsInGhostRun(feed.messages) && <GhostRunLabel name={ghostName}/>}
        {feed.live && <LiveReply live={feed.live} ghostId={ghostId} ghostName={ghostName}/>}
      </div>
        // Nothing said yet: 수정 is how the owner speaks into this conversation.
        : !error && <div className="work-transcript__empty">
          <p className="work-aside__empty">대화 기록 없음</p>
          {onEdit && <button type="button" className="link-quiet" onClick={onEdit}>수정</button>}
        </div>}
  </div>;
}
