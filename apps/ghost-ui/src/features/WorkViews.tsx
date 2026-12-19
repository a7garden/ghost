import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ObjectIcon } from '../ui/ObjectIcon';
import { ChevronRight, ListFilter, Plus, Search } from 'lucide-react';
import { Trigger as DialogTrigger } from '@radix-ui/react-dialog';
import { SearchField } from '../ui/search-field';
import { Button, Dialog, DialogContent, DialogTitle, EmptyState, Page, PageHeader } from '../ui';
import type { State, Work } from '@ghost/contract';
import { LifecycleTrack, StateGlyph, glyphLabel, workGlyph } from '../components/agent';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { uiTerms } from '../uiText';
import { decisionChip } from './decisionText';
import { isOlderRequest, liveWork, pendingDecisions, visibleGhosts } from './ghostState';
import { absoluteTime, relativeTime, useNow } from './time';
import { useHost } from '../host/context';
import { useCompact } from '../ui/adaptive';
import { searchKey, useLedgerVisit } from '../components/LedgerSearch';
import { ledgerGroup, ledgerMatch, workFilters, type WorkFilter } from './workLedger';
import { WorkDispatch } from './WorkBrief';
import { ScopeMetrics } from './ScopeMetrics';
import { workMetricsPath } from '../pets/settingsNavigation';
import './Work.css';

const RECENT_FINISHED_MS = 14 * 24 * 60 * 60 * 1_000;
const workTime = (work: Work) => work.endedAt ?? work.updatedAt;

function WorkStatusPicker({ value, counts, onChange }: {
  value: WorkFilter; counts: Record<WorkFilter, number>; onChange(value: WorkFilter): void;
}) {
  const [open, setOpen] = useState(false);
  const choices = workFilters.map(choice => <button key={choice} type="button" className="work-filter__choice"
    aria-pressed={choice === value} onClick={() => { onChange(choice); setOpen(false); }}>
    {choice} <span className="work-filter__count">{counts[choice]}</span>
  </button>);
  return <>
    <div className="work-filter" role="group" aria-label="활동 상태">{choices}</div>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="work-filter__trigger work-filter__choice" aria-label={`활동 상태: ${value}`}>
        <ListFilter size={16} aria-hidden="true"/>{value}
      </DialogTrigger>
      <DialogContent closeLabel="닫기" aria-describedby={undefined}
        onOpenAutoFocus={event => {
          const current = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('[aria-pressed="true"]');
          if (current) { event.preventDefault(); current.focus(); }
        }}>
        <DialogTitle>활동 상태</DialogTitle>
        <div className="work-filter__menu" role="group" aria-label="활동 상태">{choices}</div>
      </DialogContent>
    </Dialog>
  </>;
}

function WorkGroups({ works, ghosts, scopes, waiting, now, navigate, onCancel }: {
  works: Work[]; ghosts: State['ghosts']; scopes: State['scopes']; waiting: ReadonlyMap<string, string[]>; now: number;
  navigate(path: string): void; onCancel(work: Work): void;
}) {
  const { query, setQuery, visit, selectedRow, remember } =
    useLedgerVisit<HTMLButtonElement, { older: boolean; filter: WorkFilter }>('workBoard');
  const [older, setOlder] = useState(visit?.options?.older ?? false);
  const [filter, setFilter] = useState<WorkFilter>(visit?.options?.filter ?? '전체');
  const term = searchKey(query);
  const search = useRef<HTMLInputElement>(null);
  const counts = { 전체: 0, '내 응답 대기': 0, '진행 중': 0, '대기 중': 0, '끝난 일': 0 };

  const archivedNames = new Map(ghosts.filter(ghost => !ghost.isDefault).map(ghost => [ghost.id, ghost.name]));
  const projects = new Map(scopes.map(scope => [scope.id, scope.name]));
  const attention: Work[] = [], active: Work[] = [], paused: Work[] = [], finished: Work[] = [];
  const previews = new Map<string, string>();
  let olderCount = 0;
  for (const work of works) {
    const group = ledgerGroup(work, waiting);
    const match = ledgerMatch(work, work.scopeId ? projects.get(work.scopeId) : undefined, term);
    if (!match) continue;
    counts.전체++;
    counts[group]++;
    if (filter !== '전체' && filter !== group) continue;
    if (match.preview) previews.set(work.id, match.preview);
    if (group === '내 응답 대기') attention.push(work);
    else if (group === '진행 중') active.push(work);
    else if (group === '대기 중') paused.push(work);
    else if (term || filter !== '전체' || now - workTime(work) <= RECENT_FINISHED_MS) finished.push(work);
    else { olderCount++; if (older) finished.push(work); }
  }
  const count = attention.length + active.length + paused.length + finished.length;
  const openWork = (work: Work) => {
    remember(work.id, { older, filter });
    navigate(`/work/${encodeURIComponent(work.id)}`);
  };
  const tree = (rows: Work[]) => {
    rows.sort((a, b) => workTime(b) - workTime(a));
    const visible = new Set(rows.map(work => work.id));
    const branches = new Map<string, Work[]>();
    const roots: Work[] = [];
    for (const work of rows) {
      if (work.parentId && visible.has(work.parentId)) {
        const branch = branches.get(work.parentId);
        if (branch) branch.push(work);
        else branches.set(work.parentId, [work]);
      } else roots.push(work);
    }
    const row = (work: Work, depth: number) => {
      const indent = Math.min(depth, 3) * 8;
      const branch = branches.get(work.id);
      const actions = liveWork(work) ? waiting.get(work.id) : undefined;
      const needsOwner = !!actions;
      const glyph = workGlyph(work.state, needsOwner);
      const status = !actions ? glyphLabel[glyph] : actions.length === 1 ? actions[0] : `확인 요청 ${actions.length}건`;
      const selected = visit?.selectedId === work.id;
      const at = workTime(work);
      return <li key={work.id} className="work-tree__item">
        <div className="work-row" data-selected={selected || undefined} style={{ '--work-indent': `${indent}px` } as CSSProperties}>
          <button type="button" ref={selected ? selectedRow : undefined} className="work-row__open" aria-current={selected || undefined} onClick={() => openWork(work)}>
            <span className="work-row__glyph" aria-hidden="true"><StateGlyph state={glyph}/></span>
            <span className="work-row__copy">
              <span className="work-row__title">{work.title}</span>
              {previews.has(work.id) && <span className="work-row__preview">{previews.get(work.id)}</span>}
              <span className="work-row__meta">
                {[work.scopeId && (projects.get(work.scopeId) ?? '삭제된 프로젝트'), archivedNames.get(work.ghostId), work.activityId && '자동 활동', status].filter(Boolean).join(' · ')}
              </span>
            </span>
            <time className="work-row__time" dateTime={new Date(at).toISOString()} title={absoluteTime(at)}>{relativeTime(at, now)}</time>
          </button>
          {liveWork(work) && <LifecycleTrack className="work-row__track" state={work.state} needsOwner={needsOwner} compact stageOnly/>}
          {(work.state === 'running' || work.state === 'queued' || work.state === 'waiting') &&
            <Button variant="ghost" size="sm" className="work-row__cancel px-1.5" aria-label={`${work.title} 취소`} onClick={() => onCancel(work)}>취소</Button>}
        </div>
        {branch && <ul className="work-tree work-tree--branch" role="list" style={{ '--work-branch-indent': `${indent}px` } as CSSProperties}>{branch.map(child => row(child, depth + 1))}</ul>}
      </li>;
    };
    return <ul className="work-tree" role="list">{roots.map(work => row(work, 0))}</ul>;
  };

  return <div className="work-groups">
    <div className="work-ledger__controls">
      <WorkStatusPicker value={filter} counts={counts} onChange={setFilter}/>
      <SearchField label="제목, 요청, 결과, 파일이나 프로젝트 검색" placeholder="활동 검색" inputRef={search} value={query} onValueChange={setQuery}/>
    </div>
    {count === 0 && !olderCount
      ? <EmptyState page role="status" icon={term ? <Search/> : <ObjectIcon name="toolbox" size={56}/>}
          title={term ? '검색어와 일치하는 일이 없습니다.' : `‘${filter}’ 상태인 일이 없습니다.`}
          action={<Button variant="outline" size="sm" onClick={() => {
            setFilter('전체'); setQuery(''); search.current?.focus();
          }}>전체 보기</Button>}/>
      : (term || filter !== '전체') && <span role="status" className="sr-only">{count}건</span>}
    {attention.length > 0 && <section aria-labelledby="work-group-attention">
      <h2 id="work-group-attention" className="work-group__label" data-attention>내 응답 대기 <span>작업 {attention.length}개</span></h2>
      {tree(attention)}
    </section>}
    {active.length > 0 && <section aria-labelledby="work-group-active">
      <h2 id="work-group-active" className="work-group__label">진행 중 <span>{active.length}</span></h2>
      {tree(active)}
    </section>}
    {paused.length > 0 && <section aria-labelledby="work-group-waiting">
      <h2 id="work-group-waiting" className="work-group__label">대기 중 <span>{paused.length}</span></h2>
      {tree(paused)}
    </section>}
    {(finished.length > 0 || olderCount > 0) && <section className="work-group--history" aria-labelledby="work-group-finished">
      <h2 id="work-group-finished" className="work-group__label">끝난 일 <span>{finished.length || ''}</span></h2>
      <div id="work-finished-list">{finished.length > 0 && tree(finished)}</div>
      {olderCount > 0 && <button type="button" className="work-filter__choice work-group__more" aria-expanded={older} aria-controls="work-finished-list" onClick={() => setOlder(!older)}>{older ? '이전 기록 접기' : `2주 이전 기록 ${olderCount}건 보기`}</button>}
    </section>}
  </div>;
}

/** 맡긴 일: every Work the host keeps as delegation trees — live first, then what settled. */
export function WorkView({ state, navigate, filterGhostId, createRequested = false, onCreateClosed }: {
  state: State;
  navigate: (path: string) => void;
  /** Retain historical links to the older subset without offering an assignee picker. */
  filterGhostId: string | null;
  /** ?new=1 opens 일 맡기기 on arrival, as the command palette asks. */
  createRequested?: boolean;
  /** Drops ?new=1 without a history entry once the creator closes or succeeds. */
  onCreateClosed?(): void;
}) {
  const { client } = useHost();
  const compact = useCompact();
  const now = useNow();
  const [creating, setCreating] = useState(createRequested);
  const [cancelling, setCancelling] = useState<Work | null>(null);
  const ghosts = visibleGhosts(state.ghosts);
  const scoped = filterGhostId ? state.works.filter(work => work.ghostId === filterGhostId) : state.works;
  const createButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (createRequested) setCreating(true); }, [createRequested]);
  const requests = pendingDecisions(state);
  const recent = requests.filter(item => !isOlderRequest(item, now));
  const linked = recent.filter(item => item.workId).length;
  const waiting = new Map<string, string[]>();
  for (const decision of requests) {
    if (!decision.workId) continue;
    const actions = waiting.get(decision.workId);
    const label = decisionChip(decision);
    if (actions) actions.push(label);
    else waiting.set(decision.workId, [label]);
  }
  const closeCreator = () => {
    setCreating(false);
    if (createRequested) onCreateClosed?.();
  };
  const empty = !scoped.length && !creating;
  const createAction = !creating && <Button ref={createButton} aria-label="일 맡기기" onClick={() => setCreating(true)} disabled={!ghosts.length}>
    <Plus/><span>일 맡기기</span>
  </Button>;
  return <Page className="work-board">
    <header className="work-board__toolbar">
      {!compact && <h1 className="work-board__title">{uiTerms.activity}</h1>}
      <nav className="work-board__links" aria-label="활동 바로가기">
        <a className="work-filter__choice" href="#/inbox?news=1">소식</a>
        <a className="work-filter__choice" href="#/settings?tab=activities">자동화</a>
        <a className="work-filter__choice" href={`#${workMetricsPath}`}>{uiTerms.metrics}</a>
      </nav>
      {!empty && createAction}
    </header>
    {!filterGhostId && requests.length > 0 && <a href="#/inbox" className="work-board__requests" data-attention={recent.length > 0 || undefined}>
      <strong>{recent.length ? `${uiTerms.inbox} ${recent.length}건` : `이전 요청 ${requests.length}건`}</strong>
      {linked > 0 && linked < recent.length && <span>작업 관련 {linked}건 · 그 외 {recent.length - linked}건</span>}
      <ChevronRight size={16} aria-hidden="true"/>
    </a>}
    {filterGhostId && <Button variant="ghost" size="sm" onClick={() => navigate('/work')}>전체 활동</Button>}
    {empty && <EmptyState page icon={<ObjectIcon name="toolbox" size={56}/>} title={filterGhostId ? '맡긴 일이 없습니다.' : '아직 활동이 없습니다'}
      description={filterGhostId ? undefined : '대화에서 맡긴 일과 자동 활동의 실행 기록이 여기에 표시됩니다.'}
      action={ghosts.length > 0 ? createAction : undefined}/>}
    {creating && <WorkDispatch ghosts={ghosts} hasProjects={state.scopes.length > 0}
      defaultGhostId={ghosts.find(ghost => ghost.isDefault)?.id ?? ''}
      onClose={() => { closeCreator(); requestAnimationFrame(() => createButton.current?.focus()); }}
      onCreated={id => { closeCreator(); navigate(`/work/${encodeURIComponent(id)}`); }}/>}
    {scoped.length > 0 && <WorkGroups key={filterGhostId} works={scoped} ghosts={state.ghosts} scopes={state.scopes} waiting={waiting} now={now} navigate={navigate} onCancel={setCancelling}/>}
    {cancelling && <CancelWorkDialog work={cancelling} onCancel={() => client.send({ type: 'work.cancel', workId: cancelling.id })} onClose={() => setCancelling(null)}/>}
  </Page>;
}

export function WorkMetrics() {
  return <Page width="reading" className="work-board">
    <PageHeader title={uiTerms.metrics}/>
    <ScopeMetrics/>
  </Page>;
}

/**
 * Cancelling has no undo: the host stops the run, closes its pending decisions and cancels every
 * live delegated Work beneath it, and a cancelled Work cannot be resumed.
 */
export function CancelWorkDialog({ work, onCancel, onClose }: { work: Work; onCancel(): Promise<unknown>; onClose(): void }) {
  return <ConfirmDialog title="맡긴 일 취소" confirmLabel="일 취소" onConfirm={onCancel} onClose={onClose}>
    <p className="m-0">「{work.title}」의 진행을 멈춥니다. 기다리던 확인 요청은 닫히고, 이 일이 위임한 일도 함께 취소됩니다.</p>
    <p className="m-0">취소한 일은 다시 이어 갈 수 없습니다.</p>
  </ConfirmDialog>;
}
