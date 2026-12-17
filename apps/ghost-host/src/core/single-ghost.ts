import { reviewOf, type Conversation, type Ghost } from '@ghost/contract';
import type { Core } from './core.ts';
import { conflict, forbidden } from './errors.ts';

const MIGRATED = 'single-ghost:v1';
const ARCHIVED = '단일 Ghost로 전환하면서 보관했습니다.';
const LIVE = ['queued', 'running', 'waiting', 'verifying', 'blocked'] as const;
const REMOVED_TOOLS = new Set(['ghost_list', 'ghost_create', 'ghost_update', 'ghost_packages', 'ghost_inspect']);
const WAKE_TOOLS = new Set([
  'plan_next', 'goal_list', 'work_list', 'work_inspect', 'skill_read',
  'web_search', 'web_read', 'reach', 'source_list', 'source_check',
  'document_scopes', 'document_list', 'document_read', 'mail_search', 'mail_read',
  'memory', 'memory_search',
]);

/** Apply at admission, when advertising tools and when a persisted call actually runs. */
export function singleToolAllowed(core: Core, conversation: Conversation, name: string): boolean {
  if (!core.singleGhost) return true;
  if (!core.ledger.ghost(conversation.ghostId).isDefault || REMOVED_TOOLS.has(name) || name === 'decision_settle' || name === 'work_steer') return false;
  if (conversation.kind !== 'wake') return true;
  // Old decision wakes cannot settle or enlarge authority after cutover.
  return WAKE_TOOLS.has(name);
}

export function requireLiveIdentity(core: Core, id?: string): Ghost {
  const ghost = id === undefined ? core.ledger.defaultGhost() : core.ledger.ghost(id);
  if (!ghost) throw conflict('Ghost is not configured');
  if (core.singleGhost && !ghost.isDefault) throw forbidden('보관된 기록은 새 실행에 사용할 수 없습니다.');
  return ghost;
}

/** Preserve historical identity and evidence without transferring authority to the surviving Ghost. */
export async function enterSingleGhost(core: Core): Promise<void> {
  const { ledger } = core;
  if (!ledger.defaultGhost()) core.createGhost({ name: 'Ghost', persona: '', isDefault: true });
  if (ledger.setting(MIGRATED, false)) return;
  const ghost = requireLiveIdentity(core);
  const retired = new Set(ledger.ghosts().filter(row => row.id !== ghost.id).map(row => row.id));
  const roots = new Set<string>();
  const conversations = ledger.conversations();
  const owners = new Map(conversations.map(row => [row.id, row.ghostId]));
  for (const work of ledger.worksInState(...LIVE)) {
    const reviewer = work.acceptance.reviewer;
    if (retired.has(work.ghostId) || retired.has(owners.get(work.originConversationId) ?? '') || (reviewer?.kind === 'ghost' && retired.has(reviewer.ghostId))) roots.add(work.rootId);
  }
  const retiredWork = new Set([...roots].flatMap(id => ledger.worksInRoot(id).map(work => work.id)));
  const now = Date.now();
  ledger.tx(() => {
    // Dispose of proposals that never reached I/O before cancel() withdraws their cards.
    // An interrupted or unknown effect is different: keep it for owner reconciliation.
    const pending = ledger.pendingDecisions();
    const followed = ledger.decisionsAwaitingFollowUp();
    for (const decision of [...pending, ...followed]) {
      if (decision.kind === 'reconcile_effect') continue;
      const effect = decision.effectId ? ledger.effect(decision.effectId) : null;
      const obsolete = retired.has(decision.ghostId) || retired.has(owners.get(decision.conversationId) ?? '') ||
        (decision.workId !== null && retiredWork.has(decision.workId)) || (effect && REMOVED_TOOLS.has(effect.tool));
      if (!obsolete) {
        const review = reviewOf(decision.proposal);
        if (decision.state === 'pending' && review && typeof review.delegatedAt === 'number') {
          const { delegatedAt: _old, ...reopened } = review;
          ledger.putDecision({ ...decision, proposal: { ...decision.proposal, review: { ...reopened, expiresAt: null } } });
        }
        continue;
      }
      if (effect?.state === 'pending' && decision.kind === 'approve_effect' && decision.state === 'pending') core.effects.deny(effect.id, ARCHIVED);
      if (decision.state === 'pending') ledger.putDecision({ ...decision, state: 'cancelled', resolvedAt: now });
      ledger.markFollowedUp(decision.id, now);
    }
    for (const id of roots) {
      for (const work of ledger.worksInRoot(id).filter(row => row.parentId === null)) core.works.cancel(work.id, ARCHIVED, true);
    }
    for (const activity of ledger.activities()) {
      if (retired.has(activity.ghostId) && activity.deletedAt === null) ledger.putActivity({ ...activity, paused: true, pauseReason: ARCHIVED, deferredUntil: null, deferredReason: null, updatedAt: now });
    }
    for (const schedule of ledger.schedules()) {
      if (retired.has(schedule.ghostId) && schedule.state === 'active') ledger.putSchedule({ ...schedule, state: 'paused' });
    }
    for (const row of ledger.ghosts()) {
      if (retired.has(row.id) && row.state !== 'retired') ledger.putGhost({ ...row, state: 'retired', updatedAt: now });
    }
    const name = /^(메인(?: Ghost)?|main)$/i.test(ghost.name) ? 'Ghost' : ghost.name;
    const tools = ghost.tools.filter(tool => !REMOVED_TOOLS.has(tool));
    if (name !== ghost.name || tools.length !== ghost.tools.length) ledger.putGhost({ ...ghost, name, tools, updatedAt: now });
  });
  // Pi may have admitted a turn before shutdown. Abort before the scheduler can resume it.
  for (const row of conversations) {
    if ((retired.has(row.ghostId) || (row.workId && retiredWork.has(row.workId))) && row.busy) {
      await core.engine.abort(row.id);
      ledger.tx(() => ledger.putConversation({ ...ledger.conversation(row.id), busy: false }));
    }
  }
  ledger.tx(() => ledger.putSetting(MIGRATED, true));
}
