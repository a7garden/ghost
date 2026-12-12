import type { Work } from '@ghost/contract';
import { ChevronRight, ExternalLink, PanelRight } from 'lucide-react';
import { DotAvatar } from '../DotAvatar';
import { ContextMenu, ContextMenuAction, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '../../ui';
import { toneFor } from '../../features/ghostState';
import { absoluteTime, relativeTime } from '../../features/time';
import { LifecycleTrack } from './LifecycleTrack';
import { StateGlyph, glyphLabel, glyphTone, workGlyph } from './StateGlyph';
import { TERMINAL_WORK_STATES } from '@ghost/contract';

/** A Work another Ghost carries for this thread, at any depth below it. */
export interface ThreadDelegate { work: Work; ghostName: string; needsOwner: boolean }

const SHOWN_DELEGATES = 4;

/**
 * A thread the conversation spun off: a 맡긴 일 started from here, shown where it began
 * and kept live — state, carrier, lifecycle, and the Ghosts it delegated parts to — so the
 * one durable chat shows its branches and the collaboration under them.
 */
export function ThreadCard({ work, ghostName, needsOwner, reviewing, now, delegates = [], selected = false, onOpen, onOpenPage }: {
  work: Work;
  ghostName: string;
  needsOwner: boolean;
  reviewing?: boolean;
  now: number;
  delegates?: ThreadDelegate[];
  selected?: boolean;
  onOpen(): void;
  onOpenPage?(): void;
}) {
  const glyph = workGlyph(work.state, needsOwner);
  const shown = delegates.slice(0, SHOWN_DELEGATES);
  const settled = TERMINAL_WORK_STATES.includes(work.state);
  const at = work.endedAt ?? work.updatedAt;
  const status = reviewing ? '결과 확인' : glyphLabel[glyph];
  const preview = work.state === 'done' || reviewing ? work.result?.summary?.trim() : null;
  return <ContextMenu>
    <ContextMenuTrigger asChild touchAction="inline">
      <div className="thread-card" data-kind="thread" data-settled={settled || undefined} data-review={reviewing || undefined} data-rail="thread" data-rail-tone={glyphTone(glyph)} data-rail-label={work.title}>
        <button type="button" onClick={onOpen} aria-expanded={selected} data-thread-id={work.id}
          aria-label={`스레드: ${work.title}, ${status}${delegates.length ? `, 위임 ${delegates.length}` : ''}`}>
          <StateGlyph state={glyph}/>
          <span className="thread-card__copy">
            <span className="thread-card__heading">
              <span className="thread-card__title">{work.title}</span>
              <span className="thread-card__status">{status}</span>
            </span>
            {preview && preview !== work.title && <span className="thread-card__preview">{preview}</span>}
            {!settled && !reviewing && <span className="thread-card__meta">
              <DotAvatar profileId={work.ghostId} tone={toneFor(work.ghostId)} size={14}/>{ghostName}
            </span>}
            {shown.length > 0 && !settled && <span className="thread-card__delegates" aria-hidden="true">
              {shown.map(({ work: child, ghostName: name, needsOwner: waiting }) => <span key={child.id} className="thread-card__delegate" title={`${name}: ${child.title}`}>
                <StateGlyph state={workGlyph(child.state, waiting)} size={12}/>
                <DotAvatar profileId={child.ghostId} tone={toneFor(child.ghostId)} size={14}/>
                <span className="truncate">{child.title}</span>
              </span>)}
              {delegates.length > shown.length && <span className="thread-card__delegate">+{delegates.length - shown.length}</span>}
            </span>}
          </span>
          <span className="thread-card__end">
            <time className="thread-card__time tabular" dateTime={new Date(at).toISOString()} title={absoluteTime(at)}>{relativeTime(at, now)}</time>
            {!settled && !reviewing && <LifecycleTrack state={work.state} needsOwner={needsOwner} compact/>}
          </span>
          <ChevronRight className="thread-card__arrow" size={16} aria-hidden="true"/>
        </button>
        <ContextMenuAction/>
      </div>
    </ContextMenuTrigger>
    <ContextMenuContent aria-label="스레드 메뉴">
      <ContextMenuItem icon={<PanelRight/>} onSelect={onOpen}>스레드 열기</ContextMenuItem>
      {onOpenPage && <ContextMenuItem icon={<ExternalLink/>} onSelect={onOpenPage}>맡긴 일 페이지에서 보기</ContextMenuItem>}
    </ContextMenuContent>
  </ContextMenu>;
}
