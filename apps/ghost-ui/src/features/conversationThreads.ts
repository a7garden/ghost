import type { Conversation, Ghost, State, Work } from '@ghost/contract';
import { liveWork, pendingDecisions } from './ghostState';

const dateLabel = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const shortTime = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Child work originates in an execution session. Follow the root back to the owner's conversation. */
export function conversationWorks(works: Work[], conversationId: string | null, projectId: string | null) {
  if (!conversationId) return [];
  const roots = new Set(works.filter(work => !work.parentId && work.originConversationId === conversationId).map(work => work.id));
  return works.filter(work => (projectId === null || work.scopeId === projectId)
    && roots.has(work.parentId ? work.rootId : work.id));
}

export function conversationName(conversation: Conversation, ghost?: Ghost, compact = false): string {
  if (conversation.id === ghost?.directConversationId && conversation.scopeId == null) return '기본 대화';
  const title = conversation.title.trim();
  if (title && title !== ghost?.name) return title;
  const date = new Date(conversation.createdAt);
  return compact ? `${date.getMonth() + 1}/${date.getDate()} ${shortTime.format(date)}` : dateLabel.format(date);
}

export function conversationPath(row: Conversation, ghost?: Ghost) {
  const base = ghost?.isDefault ? '/' : `/ghosts/${encodeURIComponent(row.ghostId)}`;
  return row.id === ghost?.directConversationId && row.scopeId == null ? base : `${base}?conversation=${encodeURIComponent(row.id)}`;
}

export function originConversation(state: State, work: Work, ancestors: readonly Work[] = []) {
  // A historical root can be outside the bounded state snapshot but still be in the detail bundle.
  const root = work.parentId ? ancestors.find(item => item.id === work.rootId) ?? state.works.find(item => item.id === work.rootId) : work;
  return root && state.conversations.find(row => row.kind === 'direct' && row.id === root.originConversationId);
}

/** A single pass over the ledger, not a scan per sidebar row. Never preview a private answer. */
export function conversationDirectory(state: State) {
  const ghosts = new Map(state.ghosts.map(ghost => [ghost.id, ghost]));
  const projects = new Map(state.scopes.map(scope => [scope.id, scope.name]));
  const roots = new Map(state.works.filter(work => !work.parentId).map(work => [work.id, work.originConversationId]));
  const origins = new Map<string, string>();
  const active = new Set<string>();
  const blocked = new Set<string>();
  for (const work of state.works) {
    const origin = roots.get(work.parentId ? work.rootId : work.id);
    if (!origin) continue;
    origins.set(work.id, origin);
    if (work.state === 'blocked') blocked.add(origin);
    else if (liveWork(work)) active.add(origin);
  }
  const waiting = new Set(pendingDecisions(state).map(decision => decision.workId ? origins.get(decision.workId) : decision.conversationId));
  return state.conversations.filter(row => row.kind === 'direct')
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    .map(row => {
      const ghost = ghosts.get(row.ghostId);
      const archived = !ghost?.isDefault;
      const project = row.scopeId ? projects.get(row.scopeId) ?? '삭제된 프로젝트' : null;
      const status = archived ? null : waiting.has(row.id) || blocked.has(row.id) ? '확인 필요'
        : row.busy ? '응답 중' : active.has(row.id) ? '진행 중' : null;
      return { row, name: conversationName(row, ghost), path: conversationPath(row, ghost), archived, project, status, ghost };
    });
}
