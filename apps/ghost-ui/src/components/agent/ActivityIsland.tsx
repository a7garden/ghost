import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowRight } from 'lucide-react';
import type { State } from '@ghost/contract';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui';
import { liveWorks, currentDecisions } from '../../features/ghostState';
import { relativeTime, useNow } from '../../features/time';
import { decisionChip, decisionHeading } from '../../features/decisionText';
import { uiTerms } from '../../uiText';
import { StateGlyph, type GlyphState } from './StateGlyph';

type Entry = { id: string; glyph: GlyphState; title: string; meta: string; at: number; go(): void };

/**
 * The workspace's pulse in the title bar: who is working and what waits on the owner.
 * Silent when nothing moves; opens into every live item across Ghosts.
 */
export function ActivityIsland({ state, navigate, inline = false, attentionOnly = false, countDecisions = true }: {
  state: State; navigate(path: string): void; inline?: boolean; attentionOnly?: boolean; countDecisions?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  const names = new Map(state.ghosts.map(ghost => [ghost.id, ghost.name]));
  const decisions = currentDecisions(state).sort((a, b) => a.createdAt - b.createdAt);
  const waitingWorks = new Set(decisions.map(decision => decision.workId).filter(Boolean));
  const works = liveWorks(state).filter(work => !waitingWorks.has(work.id));
  const talking = state.conversations.filter(conversation => conversation.kind === 'direct' && conversation.busy);
  const moving = works.filter(work => work.state !== 'blocked').length + talking.length;
  const blocked = works.filter(work => work.state === 'blocked').length;
  const asks = (countDecisions ? decisions.length : 0) + blocked;
  // New pending decisions are announced once, when their count rises; a re-render or a resolution stays quiet.
  const [announcement, setAnnouncement] = useState('');
  const seen = useRef(decisions.length);
  useEffect(() => {
    if (decisions.length > seen.current) setAnnouncement(`${uiTerms.inbox} ${decisions.length}건`);
    seen.current = decisions.length;
  }, [decisions.length]);
  // Mounted even while the island is hidden, so the first arrival is heard too.
  const live = <span className="sr-only" role="status" aria-live="polite">{announcement}</span>;
  if (!asks && !moving) return live;

  const go = (path: string) => () => { setOpen(false); navigate(path); };
  const attention: Entry[] = [
    ...decisions.map(decision => ({ id: decision.id, glyph: 'attention' as const, title: decisionHeading(decision, state),
      meta: `${names.get(decision.ghostId) ?? 'Ghost'} · ${decisionChip(decision)}`, at: decision.createdAt,
      go: go(`/inbox?decision=${encodeURIComponent(decision.id)}`) })),
    ...works.filter(work => work.state === 'blocked').map(work => ({ id: work.id, glyph: 'blocked' as const, title: work.title,
      meta: names.get(work.ghostId) ?? 'Ghost', at: work.updatedAt, go: go(`/work/${encodeURIComponent(work.id)}`) })),
  ];
  const running: Entry[] = [
    ...talking.map(conversation => ({ id: conversation.id, glyph: 'running' as const, title: conversation.title || '대화',
      meta: `${names.get(conversation.ghostId) ?? 'Ghost'} · 응답 중`, at: conversation.lastActivityAt,
      go: go(`/ghosts/${encodeURIComponent(conversation.ghostId)}?conversation=${encodeURIComponent(conversation.id)}`) })),
    ...works.filter(work => work.state !== 'blocked').map(work => ({ id: work.id, glyph: work.state as GlyphState, title: work.title,
      meta: names.get(work.ghostId) ?? 'Ghost', at: work.updatedAt, go: go(`/work/${encodeURIComponent(work.id)}`) })),
  ];
  // The amber count is decisions plus blocked work, wider than the sidebar's 확인할 일 (decisions only): say so.
  const asksDetail = blocked ? countDecisions ? `결정 ${decisions.length} · 막힌 일 ${blocked}` : `막힌 일 ${blocked}` : '';
  const summary = [asks ? `확인 필요 ${asks}${asksDetail ? ` (${asksDetail})` : ''}` : '', moving ? `진행 중 ${moving}` : ''].filter(Boolean).join(', ');

  const groups = <>
    {attention.length > 0 && <IslandGroup title="확인 필요" entries={attention} now={now}
      more={{ label: uiTerms.inbox, go: go('/inbox') }}/>}
    {!attentionOnly && running.length > 0 && <IslandGroup title="진행 중" entries={running} now={now}
      more={inline ? undefined : { label: uiTerms.activity, go: go('/work') }}/>}
  </>;
  if (inline) return <section className="chat-dock__workspace" aria-label="작업실 현황">{live}{groups}</section>;
  return <>{live}<Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="island" data-attention={asks > 0 || undefined} aria-label={`작업실 현황: ${summary}`} title={`작업실 현황 · ${summary}`}>
        <Activity size={16} aria-hidden="true"/>
        {asks > 0 && <span className="island__count" data-tone="amber"><i aria-hidden="true"/>{asks}</span>}
        {moving > 0 && <span className="island__count" data-tone="signal"><i aria-hidden="true"/>{moving}</span>}
      </button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align="center" sideOffset={8} aria-label="작업실 현황" className="island-panel w-[min(380px,calc(100vw-16px))] p-1.5">
      {groups}
    </PopoverContent>
  </Popover></>;
}

function IslandGroup({ title, entries, now, more }: { title: string; entries: Entry[]; now: number; more?: { label: string; go(): void } }) {
  return <section className="island-panel__group">
    <header className="island-panel__head">
      <h2>{title}</h2>
      {more && <button type="button" onClick={more.go}>{more.label}<ArrowRight size={12} aria-hidden="true"/></button>}
    </header>
    <ul>{entries.slice(0, 6).map(entry => <li key={entry.id}>
      <button type="button" className="island-panel__row" onClick={entry.go}>
        <StateGlyph state={entry.glyph} size={15}/>
        <span className="island-panel__copy"><span>{entry.title}</span><small>{entry.meta}</small></span>
        <time className="tabular">{relativeTime(entry.at, now)}</time>
      </button>
    </li>)}</ul>
  </section>;
}
