import type { Conversation, Work } from "@ghost/contract";
import type { Ledger } from "../ledger/ledger.ts";
import { invalid } from "./errors.ts";

/** Explicit null is a mismatch for a project thread. Legacy unbound conversations still accept a reference. */
export function boundScope(conversation: Conversation, requested?: string | null): string | null {
  if (conversation.scopeId != null) {
    if (requested !== undefined && requested !== conversation.scopeId) throw invalid("the conversation belongs to another project");
    return conversation.scopeId;
  }
  return requested ?? null;
}

export function projectOf(ledger: Ledger, conversation: Conversation, work?: Work | null): string | null {
  if (conversation.scopeId != null) return conversation.scopeId;
  return (work === undefined && conversation.workId ? ledger.findWork(conversation.workId) : work)?.scopeId ?? null;
}

/** Preserve the old Ghost-wide epoch for legacy/default origins. Project threads are independent. */
export function ownerEpochKey(owner: Conversation): string {
  return `owner:epoch:${owner.scopeId == null ? owner.ghostId : owner.id}`;
}

export function wakeIsCurrent(ledger: Ledger, conversation: Conversation): boolean {
  const ownerId = ledger.setting<string | null>(`wake:owner:${conversation.id}`, null);
  const owner = ownerId ? ledger.findConversation(ownerId) : null;
  const ghost = ledger.ghost(conversation.ghostId);
  return ghost.state === "active" && ghost.deletedAt === null && !!owner && owner.kind === "direct" && owner.ghostId === conversation.ghostId
    && !ledger.setting(`wake:cancelled:${conversation.id}`, false)
    && ledger.setting<number | null>(`wake:epoch:${conversation.id}`, null) === ledger.setting(ownerEpochKey(owner), 0);
}
