import { GHOST_TOOLS, matchesToolPatterns, type Ghost } from "@ghost/contract";
import type { CodingWorkUiAuthority } from "../core/coding.ts";
import type { Core } from "../core/core.ts";
import { NoEffect } from "../core/effects.ts";
import { CommandError, forbidden } from "../core/errors.ts";
import { NotFound } from "../ledger/ledger.ts";
import type { CodingRequester } from "./ports.ts";

const UI_TOOLS: ReadonlySet<string> = new Set(GHOST_TOOLS.filter(tool => tool.startsWith("browser_") || tool.startsWith("desktop_")));
const conversationKey = (sessionId: string) => `coding:ui-conversation:${sessionId}`;

interface OwnerConversationBinding {
  conversationId: string;
  project: string | null;
  turn: number;
}

interface OwnerAuthority {
  kind: "owner";
  ghost: Ghost;
  project: string | null;
  conversationId: string | null;
  boundTurn: number | null;
  title: string;
}

type Authority = { active: number | null } & (OwnerAuthority | ({ kind: "ghost" } & CodingWorkUiAuthority));

function ifAuthorized<T>(check: () => T): T | null {
  try { return check(); }
  catch (error) {
    if (error instanceof CommandError || error instanceof NotFound) return null;
    throw error;
  }
}

/** Resolves Host-only UI dispatch authority, not a Pi Durable caller or an API principal. */
export class CodingUiAuthority {
  constructor(private readonly core: Core, private readonly ownerProject: (sessionId: string) => string | null) {}

  allowed(sessionId: string, requester: CodingRequester, tool: string): boolean {
    return UI_TOOLS.has(tool) && this.permits(this.resolve(sessionId, requester), tool);
  }

  /** A catalog can be assembled while idle without creating a conversation or reserving policy. */
  catalog(sessionId: string, requester: CodingRequester, tools: readonly string[]): string[] {
    if (tools.length === 0) return [];
    const authority = this.resolve(sessionId, requester);
    return tools.filter(tool => UI_TOOLS.has(tool) && this.permits(authority, tool));
  }

  bind(sessionId: string, requester: CodingRequester, tool: string): { hostConversationId: string; assertCurrent: () => void } {
    const authority = UI_TOOLS.has(tool) ? this.resolve(sessionId, requester, true) : null;
    if (!authority || authority.active === null || !this.permits(authority, tool)) throw forbidden("This coding turn has no live Host grant for this UI tool");
    const turn = authority.active;
    const hostConversationId = authority.kind === "ghost" ? authority.conversationId : this.bindOwner(sessionId, authority, turn);
    const identity = authority.kind === "owner"
      ? { kind: "owner" as const, ghostId: authority.ghost.id, project: authority.project }
      : { kind: "ghost" as const, attempt: authority.attempt, identity: authority.identity, effectId: authority.effectId };
    let revoked = false;
    return {
      hostConversationId,
      assertCurrent: () => {
        const current = revoked ? null : this.resolve(sessionId, requester, true);
        if (!current || current.active !== turn || current.conversationId !== hostConversationId
          || !this.permits(current, tool)
          || (identity.kind === "owner"
            ? current.kind !== "owner" || current.ghost.id !== identity.ghostId || current.project !== identity.project
            : current.kind !== "ghost" || current.attempt !== identity.attempt || current.identity !== identity.identity || current.effectId !== identity.effectId)) {
          revoked = true;
          throw new NoEffect("The coding turn no longer has this Host UI authority");
        }
      },
    };
  }

  /** The owner's browser panel shares the agent's project-bound conversation, never a delegated Work. */
  ownerBrowser(sessionId: string): string | null {
    const authority = this.resolve(sessionId, { kind: "owner" });
    if (!authority || authority.kind !== "owner" || !this.permits(authority, "browser_open")) return null;
    return this.bindOwner(sessionId, authority, authority.active ?? authority.boundTurn ?? 0);
  }

  private bindOwner(sessionId: string, authority: OwnerAuthority, turn: number): string {
    if (authority.conversationId !== null && authority.boundTurn === turn) return authority.conversationId;
    return this.core.ledger.tx(() => {
      const conversationId = authority.conversationId
        ?? this.core.createDirectConversation(authority.ghost.id, `코딩 세션 · ${authority.title}`.slice(0, 200), authority.project).id;
      this.core.ledger.putSetting(conversationKey(sessionId), { conversationId, project: authority.project, turn } satisfies OwnerConversationBinding);
      return conversationId;
    });
  }

  private resolve(sessionId: string, requester: CodingRequester, executing = false): Authority | null {
    return ifAuthorized<Authority | null>(() => {
      const ledger = this.core.ledger;
      const record = ledger.findCodingSession(sessionId);
      if (!record || record.session.state === "closed" || record.requester.kind !== requester.kind) return null;
      const { active, session } = record;
      if (active !== null && (!record.pending.includes(active) || (session.state !== "working" && session.state !== "waiting"))) return null;
      if (executing && (active === null || session.state !== "working")) return null;
      if (requester.kind === "ghost") {
        if (record.requester.kind !== "ghost" || record.requester.ghostId !== requester.ghostId || record.requester.workId !== requester.workId
          || record.requester.callId !== requester.callId || session.ghostId !== requester.ghostId || session.workId !== requester.workId) return null;
        const work = this.core.coding.uiAuthority(sessionId, requester, active);
        return work && { kind: "ghost", active, ...work };
      }
      if (session.ghostId !== null || session.workId !== null) return null;
      const ghost = ledger.defaultGhost();
      if (!ghost || ghost.state !== "active" || ghost.deletedAt !== null) return null;
      const project = this.ownerProject(sessionId);
      if (project !== null && ledger.scope(project).state !== "active") return null;
      const bound = ledger.setting<OwnerConversationBinding | null>(conversationKey(sessionId), null);
      if (bound !== null) {
        const conversation = ledger.findConversation(bound.conversationId);
        if (!conversation || conversation.id === ghost.directConversationId || conversation.kind !== "direct" || conversation.workId !== null
          || conversation.ghostId !== ghost.id || (conversation.scopeId ?? null) !== bound.project) return null;
        // A different project can get a fresh conversation only in a turn that has never used the old one.
        if (project !== bound.project && active !== null && active <= bound.turn) return null;
        // Unlike a project thread, an ordinary unscoped direct conversation can acquire message scope.
        if (project === null && bound.project === null &&
          ledger.setting<{ scopeId: string | null }>(`context:${conversation.id}`, { scopeId: null }).scopeId !== null) return null;
      }
      const reusable = bound?.project === project ? bound : null;
      return { kind: "owner", active, ghost, project, conversationId: reusable?.conversationId ?? null, boundTurn: reusable?.turn ?? null, title: session.title };
    });
  }

  private permits(authority: Authority | null, tool: string): boolean {
    if (authority === null) return false;
    return authority.kind === "owner"
      ? matchesToolPatterns(authority.ghost.tools, tool) && (!tool.startsWith("desktop_") || authority.ghost.hostExecution === true)
      : ifAuthorized(() => authority.allows(tool)) === true;
  }
}
