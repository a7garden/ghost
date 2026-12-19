import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Clock3, Inbox, MessageCircle, Undo2 } from 'lucide-react';
import { Banner, Button, Checkbox, InlineError, Page, PageHeader } from '../ui';
import type { Decision, Notification, State } from '@ghost/contract';
import { isOrdinaryQuestion, reviewOf } from '@ghost/contract';
import { glyphLabel, StateGlyph, type GlyphState } from '../components/agent';
import { nameWorkReferences } from '../components/refs';
import { useHost } from '../host/context';
import { uiTerms } from '../uiText';
import { DecisionCard, resolvedText } from './Decision';
import { conversationPath, originConversation } from './conversationThreads';
import { decisionChip, decisionHeading, decisionTone, settledDecisionLabel } from './decisionText';
import { deferDecision, ownerOrder, pruneLater, recommendedLabel, recommendedResolution, undeferDecision, useLater } from './decisionQueue';
import { isOlderRequest, pendingDecisions } from './ghostState';
import { relativeTime, useNow } from './time';
import { newsNotifications, notificationRoute } from './notificationRoute';
import { decisionScopeId } from './scopeState';
import './Inbox.css';

const SETTLED_PREVIEW = 8;
const NOTIFICATION_PAGE = 20;

const decisionPath = (id: string) => `/inbox?decision=${encodeURIComponent(id)}`;

function deckKey(event: KeyboardEvent<HTMLElement>) {
  return !event.defaultPrevented && !event.repeat && !event.nativeEvent.isComposing
    && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    && !(event.target as Element).closest('input, textarea, select, [contenteditable], .decision__report-text');
}

export function InboxView({ state, navigate, focusDecisionId, focusNews = false }: {
  state: State;
  navigate(path: string, options?: { replace?: boolean }): void;
  /** Notification and command links keep their exact target, even when it is no longer actionable. */
  focusDecisionId: string | null;
  focusNews?: boolean;
}) {
  const { client } = useHost();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const swipe = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const focusHeading = useRef(false);
  const now = useNow();
  const later = useLater();
  const [error, setError] = useState('');
  const [ack, setAck] = useState('');
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [batch, setBatch] = useState<Set<string> | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [allSettled, setAllSettled] = useState(false);
  const [notificationLimit, setNotificationLimit] = useState(NOTIFICATION_PAGE);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const batchHeading = useRef<HTMLHeadingElement>(null);
  const newsHeading = useRef<HTMLHeadingElement>(null);

  const ghostName = (id: string | null) => state.ghosts.find(ghost => ghost.id === id)?.name ?? 'Ghost';
  const projectName = (id: string | null) => id === null ? null : state.scopes.find(scope => scope.id === id)?.name ?? '삭제된 프로젝트';
  const decisionProject = (decision: Decision) => projectName(decisionScopeId(decision, state));
  const pending = pendingDecisions(state);
  const ordered = ownerOrder(handled.size ? pending.filter(decision => !handled.has(decision.id)) : pending, later);
  const active = ordered.filter(decision => later[decision.id] === undefined);
  const older = active.filter(item => isOlderRequest(item, now));
  const upNow = active.filter(item => !isOlderRequest(item, now));
  const deferred = ordered.filter(decision => later[decision.id] !== undefined);
  // “나중에” is a deliberate deferral, not consent to include it in a batch.
  const quick = upNow.filter(decision => recommendedResolution(decision));
  // Incoming higher-priority requests must not replace a decision under the pointer.
  const [anchor, setAnchor] = useState<string | undefined>(upNow[0]?.id);
  const selected = focusDecisionId === null ? upNow.find(item => item.id === anchor) ?? upNow[0]
    : ordered.find(decision => decision.id === focusDecisionId);
  useEffect(() => { if (focusDecisionId === null) setAnchor(selected?.id); }, [focusDecisionId, selected?.id]);
  const indexList = useRef<HTMLElement>(null);
  const linkedWork = selected?.workId && state.works.find(work => work.id === selected.workId);
  const origin = linkedWork ? originConversation(state, linkedWork)
    : selected && state.conversations.find(row => row.id === selected.conversationId && row.kind === 'direct');
  const originPath = origin && conversationPath(origin, state.ghosts.find(ghost => ghost.id === origin.ghostId));
  const focused = state.decisions.find(decision => decision.id === focusDecisionId);
  const unavailable = focusDecisionId === null || selected ? null
    : !focused ? '이 결정을 확인할 수 없습니다.' : '이미 처리됐거나 보관된 결정입니다.';
  const isDeferred = Boolean(selected && later[selected.id] !== undefined);
  const viewingOlder = selected && older.includes(selected);
  const deck = isDeferred ? deferred : viewingOlder ? older : upNow;
  const index = selected ? deck.findIndex(decision => decision.id === selected.id) : -1;

  const clear = !unavailable && !ordered.length;
  const showIndex = !unavailable && (ordered.length > 1 || deferred.length > 0 || older.length > 0);
  useEffect(() => {
    const list = indexList.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !current) return;
    const inset = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (inset < 0 || inset + current.offsetHeight > list.clientHeight) list.scrollTop += inset - 30;
  }, [selected?.id, showIndex, index]);

  const settled = state.decisions.filter(decision => decision.state !== 'pending')
    .sort((a, b) => (b.resolvedAt ?? b.createdAt) - (a.resolvedAt ?? a.createdAt));
  const recentSettled = ordered.length === 0 ? settled[0] : undefined;
  const historyRows = recentSettled ? settled.slice(1) : settled;
  const shownSettled = allSettled ? historyRows : historyRows.slice(0, SETTLED_PREVIEW);
  const [allNews, setAllNews] = useState(false);
  const news = newsNotifications(state);
  const notifications = allNews ? news : news.filter(item => item.createdAt > now - 7 * 86_400_000);
  const unread = notifications.some(item => item.readAt === null);
  const shownNotifications = notifications.slice(0, notificationLimit);
  const moreNotifications = notifications.length - shownNotifications.length;

  useEffect(() => {
    const ids = state.decisions.filter(decision => decision.state === 'pending').map(decision => decision.id);
    pruneLater(ids);
  }, [state.decisions]);
  // A command can succeed before its event reaches this screen. Keep its row out only until the projection catches up.
  useEffect(() => {
    if (!handled.size) return;
    const awaiting = new Set(pendingDecisions(state).filter(decision => handled.has(decision.id)).map(decision => decision.id));
    if (awaiting.size !== handled.size) setHandled(awaiting);
  }, [handled, state]);
  useEffect(() => {
    if (!ack) return;
    const timer = setTimeout(() => setAck(''), 2400);
    return () => clearTimeout(timer);
  }, [ack]);

  useEffect(() => {
    if (!focusHeading.current) return;
    if (!selected) queueHeading.current?.focus({ preventScroll: true });
    focusHeading.current = false;
  }, [selected?.id, focusDecisionId]);
  const batchOpen = batch !== null;
  useEffect(() => { if (batchOpen) batchHeading.current?.focus(); }, [batchOpen]);
  useEffect(() => {
    if (!focusNews) return;
    newsHeading.current?.scrollIntoView({ block: 'start' });
    newsHeading.current?.focus({ preventScroll: true });
  }, [focusNews]);

  const select = (id?: string) => {
    focusHeading.current = true;
    setError('');
    navigate(id ? decisionPath(id) : '/inbox', { replace: true });
  };
  const flip = (delta: number) => {
    const adjacent = index >= 0 ? deck[index + delta] : undefined;
    if (adjacent) select(adjacent.id);
  };
  const advance = (removed: ReadonlySet<string>) => {
    if (!selected || !removed.has(selected.id)) return;
    // A slow reply must not navigate back to this screen or over a newer selection.
    const [path, search] = location.hash.slice(1).split('?');
    const params = new URLSearchParams(search);
    if (!alive.current || path !== '/inbox' || params.get('decision') !== focusDecisionId || (params.get('news') === '1') !== focusNews) return;
    const remains = (decision: Decision) => !removed.has(decision.id);
    const next = deck.slice(index + 1).find(remains) ?? deck.find(remains) ?? upNow.find(remains);
    select(next?.id);
  };
  const complete = (ids: string[], message: string) => {
    setAck(message);
    if (ids.length === 0) return;
    const removed = new Set(ids);
    setHandled(current => new Set([...current, ...removed]));
    advance(removed);
  };
  const putOff = (decision: Decision) => {
    deferDecision(decision.id);
    advance(new Set([decision.id]));
  };

  const fail = (fallback: string) => (e: unknown) => setError(e instanceof Error ? e.message : fallback);
  const markRead = (ids: string[]) => { setError(''); void client.send({ type: 'notification.read', notificationIds: ids }).catch(fail('읽음 표시를 저장하지 못했습니다.')); };
  const openNotification = (item: Notification) => {
    if (item.readAt === null) markRead([item.id]);
    const destination = notificationRoute(item, state);
    if (destination) navigate(destination);
  };
  const resolveRecommended = async (decision: Decision) => {
    const resolution = recommendedResolution(decision);
    if (!resolution) return;
    await client.send({ type: 'decision.resolve', decisionId: decision.id, ...resolution });
    undeferDecision(decision.id);
    return resolution.outcome;
  };
  const dismissQuestion = (decision: Decision) => {
    if (acting) return;
    setActing(decision.id); setError('');
    void client.send({ type: 'decision.dismiss_question', decisionId: decision.id })
      .then(() => {
        undeferDecision(decision.id);
        complete([decision.id], `답변 없이 닫았습니다 · ${decisionHeading(decision, state)}`);
      })
      .catch(fail('질문을 닫지 못했습니다.'))
      .finally(() => setActing(null));
  };
  const runBatch = async () => {
    if (!batch || batchBusy) return;
    setBatchBusy(true); setError('');
    const chosen = quick.filter(decision => batch.has(decision.id));
    const done: string[] = [];
    const failed: string[] = [];
    // 하나씩 보낸다 — 한 건이 실패해도 나머지는 처리되고, 실패한 것은 목록에 그대로 남는다.
    for (const decision of chosen) {
      try {
        if (await resolveRecommended(decision)) done.push(decision.id);
      } catch { failed.push(decisionHeading(decision, state)); }
    }
    setBatchBusy(false); setBatch(null);
    queueHeading.current?.focus({ preventScroll: true });
    if (done.length) complete(done, `추천대로 ${done.length}건 처리했습니다`);
    if (failed.length) setError(`처리하지 못한 결정: ${failed.join(', ')}`);
  };

  const settledRow = (decision: Decision) => {
    const by = reviewOf(decision.proposal)?.resolvedBy;
    const result = settledDecisionLabel(decision);
    const conversation = !decision.workId && state.conversations.find(row => row.id === decision.conversationId && row.kind === 'direct');
    const path = decision.workId ? `/work/${encodeURIComponent(decision.workId)}`
      : conversation && conversationPath(conversation, state.ghosts.find(ghost => ghost.id === conversation.ghostId));
    const denied = decision.kind === 'accept_result' ? 'attention' : 'failed';
    const glyph = decision.state === 'denied' ? denied : decision.state === 'cancelled' ? 'cancelled' : 'done';
    return <LedgerRow key={decision.id} kind="settled" head={decisionHeading(decision, state)}
      mark={<span aria-hidden="true"><StateGlyph state={glyph}/></span>}
      meta={[ghostName(decision.ghostId), decisionProject(decision), by === 'main' ? `메인 Ghost · ${result}` : by === 'timeout' ? `기한 만료 · ${result}` : result]}
      preview={decision.answer} time={relativeTime(decision.resolvedAt ?? decision.createdAt, now)}
      onOpen={path ? () => navigate(path) : undefined}/>;
  };

  const queue = (heading: ReactNode, decisions: Decision[]) =>
    decisions.length > 0 && <section className="inbox-index__group">
      {heading}
      {decisions.map(decision => <QueueEntry key={decision.id} decision={decision} heading={decisionHeading(decision, state)}
        project={decisionProject(decision)} selected={decision.id === selected?.id} disabled={Boolean(batch || acting)} onOpen={select}/>)}
    </section>;

  return <Page className="inbox">
    <PageHeader title={uiTerms.inbox}/>
    <div className="inbox__workspace" data-index={showIndex || undefined}>
    {showIndex && <nav ref={indexList} className="inbox-index" aria-label="확인 요청 목록">
      {queue(<h2>확인 필요 <span>{upNow.length}</span></h2>, upNow)}
      {older.length > 0 && <details className="inbox__history" key={viewingOlder ? 'selected' : 'older'} open={Boolean(viewingOlder)}>
        <summary>7일 지난 요청 · {older.length}건</summary>
        {queue(<h2>이전 요청</h2>, older)}
      </details>}
      {queue(<h2 id="queue-later">나중에 <span>{deferred.length}</span></h2>, deferred)}
    </nav>}
    <section className="inbox__deck" data-clear={clear || undefined} aria-labelledby="queue-now"
      onKeyDown={event => {
        if (batch || acting || !selected || !deckKey(event)) return;
        if (event.code === 'KeyL' && !isDeferred) { event.preventDefault(); putOff(selected); }
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const delta = event.key === 'ArrowLeft' ? -1 : 1;
          if (deck[index + delta]) { event.preventDefault(); flip(delta); }
        }
      }}>
      <header className="inbox__deck-head">
        <h2 id="queue-now" className={clear ? 'inbox__empty' : 'section-title'} ref={queueHeading} tabIndex={-1}>
          {clear ? <><Inbox size={18} aria-hidden="true"/>지금은 확인 요청이 없습니다.</> : isDeferred ? '나중에' : viewingOlder ? '이전 요청' : '확인 필요'}
        </h2>
        {selected && deck.length > 1 && <nav className="inbox__pager" aria-label="결정 넘기기">
          <Button variant="ghost" size="icon" aria-label="이전 결정" title="이전 결정" disabled={index <= 0 || Boolean(batch || acting)} onClick={() => flip(-1)}><ChevronLeft aria-hidden="true"/></Button>
          <span role="status"><span className="sr-only">{`${deck.length}건 중 ${index + 1}번째`}</span><span aria-hidden="true">{index + 1} / {deck.length}</span></span>
          <Button variant="ghost" size="icon" aria-label="다음 결정" title="다음 결정" disabled={index + 1 >= deck.length || Boolean(batch || acting)} onClick={() => flip(1)}><ChevronRight aria-hidden="true"/></Button>
        </nav>}
      </header>
      <p className="inbox__ack" role="status">{ack && <><Check size={15} aria-hidden="true"/>{ack}</>}</p>
      {error && <InlineError>{error}</InlineError>}
      {unavailable ? <div className="inbox__empty">
        <Banner variant="info">{unavailable}</Banner>
        <Button variant="ghost" size="sm" onClick={() => select()}>확인 요청으로 돌아가기</Button>
      </div> : !selected && !clear && <p className="inbox__empty">{older.length ? '최근 7일 동안 새로 들어온 확인 요청이 없습니다.' : '미뤄 둔 결정만 남았습니다.'}</p>}
      {selected && <div key={selected.id} id={`queue-card-${selected.id}`} className="inbox__evidence" data-deck-card
        hidden={Boolean(batch)} inert={acting === selected.id}
        onPointerDown={event => {
          swipe.current = null;
          if (!event.isPrimary || event.pointerType !== 'touch' || event.clientX < 24 || event.clientX > window.innerWidth - 24 ||
            (event.target as Element).closest('button, a, input, textarea, select, summary, [contenteditable], [data-editing]')) return;
          swipe.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
        }} onPointerCancel={() => { swipe.current = null; }}
        onPointerUp={event => {
          const start = swipe.current;
          swipe.current = null;
          if (start?.pointer !== event.pointerId) return;
          const dx = event.clientX - start.x, dy = event.clientY - start.y;
          if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.6) flip(dx < 0 ? 1 : -1);
        }}>
        <DecisionCard decision={selected} ghostName={ghostName(selected.ghostId)}
          projectName={decisionProject(selected)} workTitle={state.works.find(work => work.id === selected.workId)?.title}
          autoFocus={focusDecisionId !== null && !focusNews}
          onOpenWork={id => navigate(`/work/${encodeURIComponent(id)}`)}
          onResolved={outcome => complete([selected.id], `${resolvedText(selected.kind, outcome)} · ${decisionHeading(selected, state)}`)}/>
      </div>}
      <div className="inbox__deck-tools">
        {originPath && !batch && <a className="inbox__origin" href={`#${originPath}`}>원래 대화<ArrowUpRight size={14} aria-hidden="true"/></a>}
        {quick.length > 0 && !isDeferred && !batch && !unavailable && <Button size="sm" variant="ghost" disabled={Boolean(acting)}
          onClick={() => setBatch(new Set(quick.map(decision => decision.id)))}>추천대로 처리 {quick.length}</Button>}
        {selected && !batch && <div className="inbox__deck-side">
          {selected.workId === null && isOrdinaryQuestion(selected) && <Button size="sm" variant="ghost" disabled={Boolean(acting)}
            onClick={() => dismissQuestion(selected)}>답변 없이 닫기</Button>}
          {isDeferred ? <Button size="sm" variant="ghost" disabled={Boolean(acting)} onClick={() => undeferDecision(selected.id)}><Undo2 aria-hidden="true"/>지금 보기</Button>
            : <Button size="sm" variant="ghost" disabled={Boolean(acting)} aria-keyshortcuts="L" title="나중에 (L)" onClick={() => putOff(selected)}><Clock3 aria-hidden="true"/>나중에</Button>}
        </div>}
      </div>
      {batch && <section className="queue-batch" aria-labelledby="queue-batch-title">
        <h3 id="queue-batch-title" className="section-title" ref={batchHeading} tabIndex={-1}>추천대로 처리</h3>
        <p className="queue-batch__note">선택한 항목을 아래 내용대로 답변하거나 승인합니다. 전송, 결제, 삭제는 제외됩니다.</p>
        <ul className="queue-batch__list">{quick.map(decision => <li key={decision.id}>
          <Checkbox checked={batch.has(decision.id)} disabled={batchBusy} aria-label={decisionHeading(decision, state)}
            onCheckedChange={checked => setBatch(current => { const next = new Set(current); if (checked) next.add(decision.id); else next.delete(decision.id); return next; })}/>
          <span className="queue-batch__title">{decisionHeading(decision, state)}</span>
          <span className="queue-batch__answer">{recommendedLabel(decision)}</span>
        </li>)}</ul>
        <div className="queue-batch__actions">
          <Button variant="ghost" disabled={batchBusy} onClick={() => { setBatch(null); queueHeading.current?.focus(); }}>취소</Button>
          <Button disabled={batchBusy || !quick.some(decision => batch.has(decision.id))} onClick={() => void runBatch()}>{batchBusy ? '처리 중…' : `${quick.filter(decision => batch.has(decision.id)).length}건 처리`}</Button>
        </div>
      </section>}
    </section>

    </div>

    {(focusNews || notifications.length > 0) && <section className="inbox__group" aria-labelledby="inbox-news">
      <div className="inbox__group-head">
        <h2 ref={newsHeading} tabIndex={-1} id="inbox-news" className="section-title">소식</h2>
        {unread && <Button variant="ghost" size="sm" onClick={() => markRead(notifications.filter(item => item.readAt === null).map(item => item.id))}>모두 읽음</Button>}
      </div>
      {!notifications.length && <p className="inbox__empty">{news.length ? '최근 7일 동안 새 소식이 없습니다.' : '아직 소식이 없습니다.'}</p>}
      <ul className="inbox__rows">{shownNotifications.map(item => {
        const message = item.kind === 'message';
        const ghost = item.ghostId ? ghostName(item.ghostId) : null;
        const linked = item.decisionId ? state.decisions.find(decision => decision.id === item.decisionId) : undefined;
        const scope = item.workId ? state.works.find(work => work.id === item.workId)?.scopeId ?? null : linked ? decisionScopeId(linked, state) : null;
        const processed = item.kind === 'decision' && linked !== undefined && linked.state !== 'pending';
        const glyph: GlyphState | null = item.kind === 'work_done' ? 'done' : item.kind === 'work_failed' ? 'failed' : null;
        const isUnread = item.readAt === null;
        const preview = processed ? null : message && item.body ? nameWorkReferences(item.body, state.works) : item.body;
        return <LedgerRow key={item.id} kind={glyph === 'done' ? 'completion' : 'notification'} unread={isUnread}
          mark={glyph ? <StateGlyph state={glyph}/> : <MessageCircle size={15} aria-hidden="true"/>}
          head={message && ghost ? ghost : item.title} meta={[message ? null : ghost, projectName(scope), processed ? '처리됨' : glyph ? glyphLabel[glyph] : null]}
          preview={preview} time={relativeTime(item.createdAt, now)}
          onOpen={isUnread || notificationRoute(item, state) ? () => openNotification(item) : undefined}/>;
      })}</ul>
      {moreNotifications > 0 && <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setNotificationLimit(limit => limit + NOTIFICATION_PAGE)}>
        {Math.min(moreNotifications, NOTIFICATION_PAGE)}건 더 보기</Button>}
    </section>}

    {!allNews && news.length > notifications.length && <Button variant="ghost" size="sm" onClick={() => setAllNews(true)}>이전 소식 {news.length - notifications.length}건 보기</Button>}
    {recentSettled && <section className="inbox__group" aria-labelledby="queue-recent">
      <h2 id="queue-recent" className="section-title">최근 처리한 결정</h2>
      <ul className="inbox__rows">{settledRow(recentSettled)}</ul>
    </section>}

    {historyRows.length > 0 && <details className="inbox__history">
      <summary className="section-title">처리한 결정</summary>
      <ul className="inbox__rows">{shownSettled.map(settledRow)}</ul>
      {historyRows.length > SETTLED_PREVIEW && <Button variant="ghost" size="sm" aria-expanded={allSettled} onClick={() => setAllSettled(value => !value)}>
        {allSettled ? '접기' : `${historyRows.length - SETTLED_PREVIEW}건 더 보기`}</Button>}
    </details>}
  </Page>;
}

function QueueEntry({ decision, heading, project, selected, disabled, onOpen }: {
  decision: Decision; heading: string; project: string | null; selected: boolean; disabled: boolean; onOpen(id: string): void;
}) {
  return <button type="button" aria-current={selected || undefined} disabled={disabled}
    onClick={() => onOpen(decision.id)} title={heading}>
    <span className="inbox-index__meta">
      <span data-tone={decisionTone(decision)}>{decisionChip(decision)}</span>
      <span className="truncate">{project}</span>
      {selected && <ChevronRight size={14} aria-hidden="true"/>}
    </span>
    <strong>{heading}</strong>
  </button>;
}

/** The same leading mark, title, metadata and trailing value across the secondary groups. */
function LedgerRow({ kind, mark, head, meta, preview, time, unread, onOpen }: {
  kind: 'settled' | 'notification' | 'completion'; mark: ReactNode; head: string; meta: (string | null)[];
  preview?: string | null; time: string; unread?: boolean; onOpen?: () => void;
}) {
  const metadata = meta.filter(Boolean).join(' · ');
  const content = <>
    <span className="inbox-row__mark">{mark}</span>
    <span className="inbox-row__copy">
      <span className="inbox-row__title">{head}</span>
      {metadata && <span className="inbox-row__meta">{metadata}</span>}
      {preview && <span className="inbox-row__preview feed__body">{preview}</span>}
    </span>
    <time className="inbox-row__value">{time}</time>
    {unread && <span className="inbox-row__unread"><span className="sr-only">읽지 않음</span></span>}
  </>;
  return <li data-unread={unread || undefined}>
    {onOpen
      ? <button type="button" className="inbox-row" data-inbox-kind={kind} onClick={onOpen}>{content}</button>
      : <div className="inbox-row" data-inbox-kind={kind}>{content}</div>}
  </li>;
}
