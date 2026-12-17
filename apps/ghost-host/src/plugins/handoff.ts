import type { Core } from "../core/core.ts";
import { CommandError, forbidden } from "../core/errors.ts";
import { idFor } from "../core/ids.ts";
import { assertFetchableUrl } from "../integrations/netguard.ts";
import type { BrowserPort, BrowserSessionRef } from "../integrations/ports.ts";
import type { Scope } from "../tools/shared.ts";

type LiveScope = Scope & { assertLive?: () => void };
type HandoffContext = {
  core: Core;
  browser: Pick<BrowserPort, "beginHandoff" | "endHandoff">;
  sessionOf(scope: Scope): BrowserSessionRef;
  currentUrl(scope: Scope): Promise<string>;
  invalidateHandoffRefs(scope: Scope): void;
};

const transfers = new WeakMap<Core, Map<string, Promise<void>>>();
function startingFor(core: Core) {
  let pending = transfers.get(core);
  if (!pending) transfers.set(core, pending = new Map());
  return pending;
}

/** Both entry points close agent admission synchronously. A racing answer
 * must wait for this exact transfer, including when it came from the UI. */
export async function startHandoff(core: Core, browser: Pick<BrowserPort, "beginHandoff">, ref: BrowserSessionRef,
  id: string, url: string | null, reason: string, authorize?: () => void, invalidate?: () => void) {
  const owner = url === null;
  const startingHandoffs = startingFor(core);
  // Policy admits the question; the backend closes model admission before enabling owner control.
  const decision = core.decisions.ask(ref.conversationId, owner ? "브라우저를 직접 조작하고 있어요" : "브라우저에서 직접 처리해 주세요", reason, [], id, { browserHandoff: { url, reason, live: true, ...(owner ? { ownerInitiated: true } : {}) } });
  if (decision.state === "denied") throw forbidden("Browser handoff was denied by policy");
  invalidate?.();
  try {
    const starting = browser.beginHandoff(ref, authorize);
    startingHandoffs.set(decision.id, starting);
    await starting;
  } catch {
    const message = "Browser handoff could not start; the owner was not given control. Take a fresh browser_snapshot before continuing.";
    core.ledger.tx(() => {
      const current = core.ledger.decision(decision.id);
      core.ledger.putDecision({
        ...current,
        ...(current.state === "pending" ? { state: "cancelled", resolvedAt: Date.now() } : {}),
        detail: `${current.detail}\n\n${message}`,
        proposal: { ...current.proposal, browserHandoffStartFailed: true },
      });
    });
    if (decision.workId && !core.ledger.pendingDecisions({ workId: decision.workId }).length) core.works.resumeFromWaiting(decision.workId);
    throw new CommandError("unavailable", message);
  } finally {
    startingHandoffs.delete(decision.id);
  }
  return decision.id;
}

/** Ownership checks stay mounted even when new handoff requests are disabled.
 * The ledger, not these per-Host in-flight caches, owns the decision. */
export function browserOwnership({ core, browser, sessionOf, currentUrl, invalidateHandoffRefs }: HandoffContext) {
  const startingHandoffs = startingFor(core);
  const resumingHandoffs = new Map<string, Promise<string | null>>();
  const endedHandoffs = new Map<string, string>();
  function latestHandoff(scope: Scope) {
    return core.ledger.db.query(`SELECT id, created_at AS createdAt FROM decisions WHERE conversation_id = ?
      AND json_type(proposal, '$.browserHandoff') = 'object'
      AND json_extract(proposal, '$.policy.evaluation.decision') IS NOT 'deny'
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(scope.conversation.id) as { id: string; createdAt: number } | null;
  }
  async function ready(scope: LiveScope) {
    const id = latestHandoff(scope)?.id;
    if (!id || endedHandoffs.get(scope.conversation.id) === id) return null;
    const decision = core.ledger.decision(id);
    if (decision.state === "pending") throw forbidden("The owner is using the browser handoff; wait for their answer");
    if (decision.proposal?.browserHandoffStartFailed) return null; // Backend admission was restored.
    const inFlight = resumingHandoffs.get(id);
    if (inFlight) return inFlight;
    const resume = Promise.resolve().then(async () => {
      await startingHandoffs.get(id);
      const resumed = await browser.endHandoff(sessionOf(scope), scope.assertLive);
      invalidateHandoffRefs(scope);
      endedHandoffs.set(scope.conversation.id, id);
      return resumed.fallback ? "The handoff page URL could not be recovered; the browser resumed at about:blank." : null;
    }).finally(() => resumingHandoffs.delete(id));
    resumingHandoffs.set(id, resume);
    return resume;
  }
  core.decisions.onBrowserReturned(async decision => {
    const conversation = core.ledger.conversation(decision.conversationId);
    const scope = { conversation, ghost: core.ledger.ghost(conversation.ghostId), work: conversation.workId ? core.ledger.work(conversation.workId) : null };
    if (latestHandoff(scope)?.id !== decision.id) return;
    await ready(scope);
  });
  async function request(scope: LiveScope, reason: string, callId: string) {
    const id = idFor(scope.conversation.id, callId);
    const priorHandoff = latestHandoff(scope)?.id;
    const url = (await assertFetchableUrl(await currentUrl(scope), "page url")).href;
    const existing = core.ledger.findDecision(id);
    if (existing?.state === "denied") throw forbidden("Browser handoff was denied by policy");
    if (existing?.state === "cancelled") throw new CommandError("unavailable", "Browser handoff was cancelled");
    if (existing) return `Browser handoff (${existing.id})`;
    if (latestHandoff(scope)?.id !== priorHandoff) throw forbidden("Browser ownership changed while preparing the handoff; check the current browser first");
    scope.assertLive?.();
    await startHandoff(core, browser, sessionOf(scope), id, url, reason, scope.assertLive, () => invalidateHandoffRefs(scope));
    return `Browser handoff (${id}); the owner can work this browser from their phone or Mac and answers when finished`;
  }
  return { latestHandoff, ready, request };
}

export const HANDOFF_GUIDANCE = "Reuse the current tab and authorized sign-in. Use browser_handoff for CAPTCHA, 2FA, SSO and passkeys. Wait for the owner to return control, then take a fresh browser_snapshot and continue the original task without asking for a chat reply. Never switch browsers to bypass a restriction.";
