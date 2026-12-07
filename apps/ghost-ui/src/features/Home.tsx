import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Bell, BriefcaseBusiness, Columns2, Folder, GripHorizontal, Inbox, Plus, SlidersHorizontal, X } from 'lucide-react';
import type { Ghost, Message, State } from '@ghost/contract';
import { Button, Composer } from '../ui';
import { glyphLabel, PresenceAvatar, StateGlyph, workGlyph } from '../components/agent';
import { nameWorkReferences } from '../components/refs';
import { routeLabels, uiTerms } from '../uiText';
import { decisionHeading } from './decisionText';
import { ownerOrder, useLater } from './decisionQueue';
import { liveWorks, pendingDecisions } from './ghostState';
import { defaultHomeLayout, HOME_LAYOUT_KEY, moveHomeWidget, readHomeLayout, type HomeWidget, type WidgetId } from './homeLayout';
import { newsNotifications } from './notificationRoute';
import { useOutbox } from './outbox';
import { relativeTime, useNow } from './time';
import './Home.css';

const widgets = {
  review: { title: uiTerms.inbox, path: '/inbox', Icon: Inbox },
  work: { title: uiTerms.work, path: '/work', Icon: BriefcaseBusiness },
  projects: { title: routeLabels.scopes, path: '/scopes', Icon: Folder },
  news: { title: '소식', path: '/inbox?news=1', Icon: Bell },
};
const noMessages: readonly Message[] = [];

export function HomeView({ state, main, mainChatPath, draft, onDraftChange, navigate }: {
  state: State; main: Ghost | undefined; mainChatPath: string | null;
  draft: string; onDraftChange(value: string): void; navigate(path: string): void;
}) {
  const now = useNow();
  const later = useLater();
  const [layout, setLayout] = useState(() => {
    try { return readHomeLayout(localStorage.getItem(HOME_LAYOUT_KEY)); } catch { return defaultHomeLayout(); }
  });
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState<{ id: WidgetId; over?: WidgetId } | null>(null);
  const [status, setStatus] = useState('');
  const home = useRef<HTMLDivElement>(null);
  const restore = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!restore.current) return;
    home.current?.querySelector<HTMLElement>(restore.current)?.focus({ preventScroll: true });
    restore.current = null;
  }, [layout]);
  const change = (next: HomeWidget[], message: string, focus?: string) => {
    try { localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(next)); setStatus(message); }
    catch { setStatus('이 기기에 배치를 저장할 수 없습니다. 현재 화면에만 적용됩니다.'); }
    restore.current = focus ?? null;
    setLayout(next);
  };
  const visible = layout.filter(widget => !widget.hidden);
  const hidden = layout.filter(widget => widget.hidden);
  const move = (id: WidgetId, to: WidgetId, focus?: string) => {
    const next = moveHomeWidget(layout, id, to);
    if (next === layout) return;
    const position = next.filter(widget => !widget.hidden).findIndex(widget => widget.id === id) + 1;
    change(next, `${widgets[id].title}: ${position}번째`, focus);
  };
  const patch = (id: WidgetId, update: Partial<Pick<HomeWidget, 'wide' | 'hidden'>>, message: string, focus?: string) =>
    change(layout.map(widget => widget.id === id ? { ...widget, ...update } : widget), message, focus);

  const pending = ownerOrder(pendingDecisions(state), later);
  const next = pending[0];
  const work = liveWorks(state).slice(0, 2);
  const projects = state.scopes.slice(0, 2);
  const notices = newsNotifications(state);
  const latestCompletion = notices.find(item => item.kind === 'work_done' && item.workId);
  const news = latestCompletion ? [latestCompletion, ...notices.filter(item => item !== latestCompletion).slice(0, 1)] : notices.slice(0, 2);
  const ghostName = (id: string) => state.ghosts.find(ghost => ghost.id === id)?.name ?? 'Ghost';
  const content: Record<WidgetId, ReactNode> = {
    review: <>
      {next ? <>
        <span className="home-review__title">{decisionHeading(next, state)}</span>
        <span className="home-widget__meta">{ghostName(next.ghostId)}{later[next.id] !== undefined ? ' · 나중에 보기' : ''}</span>
      </> : <p className="home-widget__empty">지금 확인할 결정이 없습니다.</p>}
    </>,
    work: work.length ? <ul className="home-widget__rows">{work.map(item => {
      const glyph = workGlyph(item.state, pending.some(decision => decision.workId === item.id));
      return <li key={item.id}><HomeRow path={`/work/${encodeURIComponent(item.id)}`} editing={editing} navigate={navigate}
        title={item.title} meta={<><span aria-hidden="true"><StateGlyph state={glyph} size={12}/></span>{glyphLabel[glyph]} · {ghostName(item.ghostId)}</>}/></li>;
    })}</ul> : <p className="home-widget__empty">진행 중인 일이 없습니다.</p>,
    projects: projects.length ? <ul className="home-widget__rows">{projects.map(item =>
      <li key={item.id}><HomeRow path={`/scopes/${encodeURIComponent(item.id)}`} editing={editing} navigate={navigate}
        title={item.name} meta={item.state === 'paused' ? '일시 중지' : null}/></li>)}</ul> : <p className="home-widget__empty">아직 프로젝트가 없습니다.</p>,
    news: news.length ? <ul className="home-widget__rows">{news.map(item => <li key={item.id}>
      <HomeRow title={nameWorkReferences(item.title, state.works)} done={item.kind === 'work_done'}
        path={item.kind === 'work_done' && item.workId ? `/work/${encodeURIComponent(item.workId)}` : undefined} editing={editing} navigate={navigate}
        meta={nameWorkReferences(item.body ?? '', state.works) || relativeTime(item.createdAt, now)}/>
    </li>)}</ul> : <p className="home-widget__empty">아직 도착한 소식이 없습니다.</p>,
  };

  const conversationId = main && state.conversations.some(item => item.id === main.directConversationId && item.kind === 'direct'
    && item.ghostId === main.id && item.scopeId == null) ? main.directConversationId : null;
  const outbox = useOutbox(conversationId, noMessages);
  const composerBlocked = !mainChatPath || !conversationId ? '메인 Ghost의 대화를 열 수 없습니다.'
    : main?.state !== 'active' || main.deletedAt !== null ? '메인 Ghost가 재개되면 보낼 수 있습니다.'
    : !state.runtime.ready ? '모델을 연결하면 메시지를 보낼 수 있습니다.' : null;
  const addWidget = hidden.length > 0 && <div className="home__add">
    {hidden.map(({ id }) => <Button key={id} variant="ghost" size="sm" aria-label={`${widgets[id].title} 위젯 추가`} data-add={id}
      onClick={() => patch(id, { hidden: false }, `${widgets[id].title} 위젯 추가함`, `[data-remove="${id}"]`)}><Plus aria-hidden="true"/>{widgets[id].title}</Button>)}
  </div>;

  return <div ref={home} className="home" onKeyDown={event => {
    if (!editing || event.defaultPrevented || event.key !== 'Escape') return;
    setEditing(false); home.current?.querySelector<HTMLElement>('[data-home-edit]')?.focus();
  }}>
    <div className="home__scroll" data-scroll-viewport>
      <div className="home__column">
        <header className="home__head">
          <h1>{routeLabels.home}</h1>
          <div className="home__toolbar">
            {editing && <Button variant="ghost" size="sm" onClick={() => change(defaultHomeLayout(), '기본 배치로 돌아왔습니다.', '[data-home-edit]')}>기본 배치</Button>}
            <Button variant="ghost" size="sm" data-home-edit="" aria-expanded={editing} aria-controls="home-widgets"
              onClick={() => { setEditing(value => !value); setDrag(null); }}>{editing ? '완료' : <><SlidersHorizontal aria-hidden="true"/>위젯 편집</>}</Button>
          </div>
        </header>
        {editing && addWidget}
        <div className="home__grid" id="home-widgets" data-editing={editing || undefined}>
          {visible.map(({ id, wide }, index) => {
            const { title, Icon, path } = widgets[id];
            const reviewPath = id === 'review' && next ? `/inbox?decision=${encodeURIComponent(next.id)}` : path;
            const open = id === 'review' ? reviewPath : path;
            return <section key={id} aria-labelledby={`home-widget-${id}`} className="home-widget ghost-glass-panel"
              data-widget={id} data-wide={wide || undefined} data-drop={drag?.over === id || undefined}
              onDragOver={event => {
                if (!editing || !drag || drag.id === id) return;
                event.preventDefault(); event.dataTransfer.dropEffect = 'move';
                if (drag.over !== id) setDrag({ id: drag.id, over: id });
              }} onDragLeave={event => {
                if (drag?.over === id && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDrag({ id: drag.id });
              }} onDrop={event => {
                if (!editing || !drag) return;
                event.preventDefault(); move(drag.id, id); setDrag(null);
              }}>
              {editing && <div className="home-widget__tools" role="group" aria-label={`${title} 위젯 편집`}>
                <span className="home-widget__handle" aria-hidden="true" title="끌어서 이동" draggable
                  onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); setDrag({ id }); }}
                  onDragEnd={() => setDrag(null)}><GripHorizontal size={18}/></span>
                {([-1, 1] as const).map(delta => {
                  const target = visible[index + delta];
                  const direction = delta === -1 ? '앞으로' : '뒤로';
                  const selector = `${id}-${delta}`;
                  const Arrow = delta === -1 ? ArrowUp : ArrowDown;
                  return <button type="button" key={delta} data-move={selector} aria-label={`${title} 위젯 ${direction}`} title={direction}
                    aria-disabled={!target || undefined} onClick={() => target && move(id, target.id, `[data-move="${selector}"]`)}><Arrow size={16}/></button>;
                })}
                <button type="button" aria-pressed={wide} aria-label={`${title} 위젯 넓게`} title={wide ? '좁게' : '넓게'}
                  onClick={() => patch(id, { wide: !wide }, `${title} 위젯: ${wide ? '좁게' : '넓게'}`)}><Columns2 size={16}/></button>
                <button type="button" data-remove={id} aria-label={`${title} 위젯 숨기기`} title="숨기기"
                  onClick={() => patch(id, { hidden: true }, `${title} 위젯 숨김`, `[data-add="${id}"]`)}><X size={16}/></button>
              </div>}
              <div className="home-widget__head">
                <h2 id={`home-widget-${id}`}><Icon size={16} aria-hidden="true"/>{editing ? title :
                  <a className={id === 'review' ? 'home-widget__cover' : ''} href={`#${open}`} onClick={event => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault(); navigate(open);
                  }}>{title}<ArrowRight size={14} aria-hidden="true"/></a>}</h2>
                {id === 'review' && pending.length > 0 && <span className="home-review__count"><strong>{pending.length}</strong>건<span className="sr-only"> 대기 중</span></span>}
              </div>
              {content[id]}
            </section>;
          })}
        </div>
        {!editing && visible.length === 0 && <p className="home__empty">홈에 표시할 위젯이 없습니다.</p>}
        <span className="sr-only" role="status">{status}</span>
      </div>
    </div>
    <div className="home__dock">
      <div className="home__column home__compose">
        {composerBlocked && <div className="home__compose-note">{composerBlocked}{!state.runtime.ready && <Button variant="ghost" size="sm" onClick={() => navigate('/settings?tab=models')}>모델 설정</Button>}</div>}
        <Composer className="home-composer" label={`${main?.name ?? '메인 Ghost'}에게 메시지`} placeholder={`${main?.name ?? '메인 Ghost'}에게 메시지`}
          header={main && <span className="home-composer__avatar" aria-hidden="true"><PresenceAvatar ghostId={main.id} state="idle" size={24}/></span>}
          submitLabel="메시지 보내기" value={draft} onValueChange={onDraftChange} disabled={Boolean(composerBlocked)}
          onSubmit={text => {
            if (composerBlocked || !conversationId || !mainChatPath) return;
            outbox.post({ type: 'message.send', conversationId, text, scopeId: null });
            onDraftChange(''); navigate(mainChatPath);
          }}/>
      </div>
    </div>
  </div>;
}

function HomeRow({ title, meta, path, done, editing, navigate }: {
  title: string; meta?: ReactNode; path?: string; done?: boolean; editing?: boolean; navigate?(path: string): void;
}) {
  const content = <>
    <span className="home-widget__row-head">
      {done && <span className="home-widget__completion"><StateGlyph state="done" size={13} accessibleLabel=""/>{glyphLabel.done}</span>}
      <span className="home-widget__row-title">{title}</span>
    </span>
    {meta && <span className="home-widget__meta">{meta}</span>}
  </>;
  const props = { className: 'home-widget__row', 'data-complete': done || undefined };
  return path && !editing ? <a {...props} href={`#${path}`} onClick={event => {
    if (!navigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); navigate(path);
  }}>{content}</a> : <div {...props}>{content}</div>;
}
