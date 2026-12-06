import type { Notification, State } from '@ghost/contract';
import { embeddedSessionPath } from './CodingSessionModel';

/** Decision history keeps withdrawn requests and previously accepted results; news shows the completion instead. */
export function newsNotifications(state: State): Notification[] {
  const completed = new Set(state.notifications.filter(item => item.kind === 'work_done').map(item => item.workId));
  const hidden = new Set(state.decisions.filter(decision => decision.state === 'pending' || decision.state === 'cancelled'
    || (decision.kind === 'accept_result' && decision.state === 'approved' && decision.workId !== null && completed.has(decision.workId)))
    .map(decision => decision.id));
  return state.notifications.filter(item => !item.decisionId || !hidden.has(item.decisionId))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Inbox and native notification taps share the same precedence, including settled decisions. */
export function notificationRoute(item: Notification, state: State): string | null {
  const session = /^session:(coding-[^:]+):turn:\d+:waiting$/.exec(item.id);
  if (session) return embeddedSessionPath(session[1]!);
  if (item.decisionId && state.decisions.some(decision => decision.id === item.decisionId && decision.state === 'pending')) return `/inbox?decision=${encodeURIComponent(item.decisionId)}`;
  if (item.workId) return `/work/${encodeURIComponent(item.workId)}`;
  const conversation = state.conversations.find(entry => entry.id === item.conversationId);
  if (!conversation) return null;
  if (conversation.kind !== 'direct') return conversation.workId ? `/work/${encodeURIComponent(conversation.workId)}` : null;
  const query = `?conversation=${encodeURIComponent(conversation.id)}`;
  if (conversation.scopeId != null && state.scopes.some(scope => scope.id === conversation.scopeId)) {
    return `/scopes/${encodeURIComponent(conversation.scopeId)}${query}`;
  }
  return `/ghosts/${encodeURIComponent(conversation.ghostId)}${query}`;
}
