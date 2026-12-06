import { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import type { CodingSession, Scope, State, Work } from '@ghost/contract';
import { Button, InlineError } from '../../ui';
import { useWorkbenchAttention } from '../../features/WorkbenchAttention';
import { WorkbenchChanges } from '../../features/WorkbenchChanges';
import { StateGlyph, glyphLabel, workGlyph } from '../agent';
import { projectWork } from '../../features/scopeState';
import { absoluteTime, relativeTime } from '../../features/time';
import { workReason } from '../../features/workText';

/** A delegated Work row, including a question from its own coding run when present. */
export function ProjectWorkRow({ work, ghost, needsOwner, now, navigate, agentQuestion }: {
  work: Work; ghost: string; needsOwner: boolean; now: number; navigate(path: string): void; agentQuestion?: string;
}) {
  const glyph = workGlyph(work.state, needsOwner);
  const at = work.endedAt ?? work.updatedAt;
  const reason = workReason(work);
  return <li><button type="button" className="project-item" onClick={() => navigate(`/work/${encodeURIComponent(work.id)}`)}>
    <span className="project-item__mark" aria-hidden="true"><StateGlyph state={glyph}/></span>
    <span className="project-item__copy">
      <span className="project-item__title">{work.title}</span>
      <span className="project-item__meta">{ghost} · {agentQuestion ? `에이전트 답변 대기 · ${agentQuestion}` : `${glyphLabel[glyph]}${reason ? ` · ${reason}` : ''}`}</span>
    </span>
    <time className="project-item__value" dateTime={new Date(at).toISOString()} title={absoluteTime(at)}>{relativeTime(at, now)}</time>
  </button></li>;
}


/** Directly started coding agents stay in the project's conversation workspace. */
export function ProjectWork({ state, scope, now, navigate }: { state: State; scope: Scope; now: number; navigate(path: string): void }) {
  const [changes, showChanges] = useState(false);
  const { sessions, listError, setShowPicker, reloadList } = useWorkbenchAttention(null, null);
  const { works, live, settled, pending } = projectWork(state, scope.id);
  const observeAgents = live.length > 0;
  useEffect(() => { setShowPicker(observeAgents); }, [observeAgents, setShowPicker]);

  const waiting = new Set(pending.map(decision => decision.workId));
  const liveIds = new Set(live.map(work => work.id));
  const questions = new Map<string, CodingSession>();
  for (const session of sessions.values()) {
    const { workId } = session;
    if (session.state !== 'waiting' || workId === null || !liveIds.has(workId) || waiting.has(workId)) continue;
    if (session.updatedAt > (questions.get(workId)?.updatedAt ?? -1)) questions.set(workId, session);
  }
  const group = (label: string, items: Work[], compact = false) => {
    const rows = items.map(work => ({ at: questions.get(work.id)?.updatedAt ?? work.endedAt ?? work.updatedAt, node: <ProjectWorkRow key={work.id} work={work}
      ghost={state.ghosts.find(ghost => ghost.id === work.ghostId)?.name ?? 'Ghost'} needsOwner={waiting.has(work.id) || questions.has(work.id)}
      agentQuestion={questions.has(work.id) ? questions.get(work.id)?.pendingDialog?.title || '응답이 필요합니다.' : undefined} now={now} navigate={navigate}/> }));
    return rows.length > 0 && <section className={`ghost-widget${compact ? ' ghost-widget--compact' : ''}`} aria-label={label}>
      <h2 className="ghost-widget__title">{label}</h2>
      <ul className="project-list">{rows.sort((a, b) => b.at - a.at).map(({ node }) => node)}</ul>
    </section>;
  };
  return <div className="ghost-widget-grid">
    {scope.paths[0] && <div className="project-work__tools">
      <Button variant="ghost" size="sm" onClick={() => showChanges(true)}><GitCompare aria-hidden="true"/>git 변경</Button>
    </div>}
    {observeAgents && listError && <InlineError onRetry={reloadList} retryLabel="다시 불러오기">{listError}</InlineError>}
    {group('답변 대기', live.filter(work => questions.has(work.id)), true)}
    {group('진행 중', live.filter(work => !questions.has(work.id)), true)}
    {group('작업 기록', settled)}
    {works.length === 0 && <p className="ghost-widget project-work__empty project-empty">맡긴 일이 없습니다.</p>}
    {changes && scope.paths[0] && <WorkbenchChanges root={scope.paths[0]} onClose={() => showChanges(false)}/>}
  </div>;
}
