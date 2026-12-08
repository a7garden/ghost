import { defineTool } from "./define.ts";
import { Type } from "typebox";
import { ADAPTATION_MAX_CHARS, CAPABILITY_DECLINE, CAPABILITY_GRANT, GhostToolList, HOST_TOOLS, type CapabilityRequest, type GhostTool } from "@ghost/contract";
import { defineExtension, type Extension, type ToolExecutionResult } from "@earendil-works/pi-durable";
import type { Core } from "../core/core.ts";
import { updateGhost } from "../core/commands.ts";
import { reviseConfiguration } from "../core/configuration.ts";
import { conflict, forbidden, invalid } from "../core/errors.ts";
import { digestOf, idFor } from "../core/ids.ts";
import { errorResult, scopeOf, type Scope } from "./shared.ts";
import { projectOf } from "../core/conversation-scope.ts";

const text = (message: string): ToolExecutionResult => ({ output: [{ type: "text", text: message }] });

/**
 * 2026-11-10 owner decision: a Ghost shared from elsewhere meets an environment that differs a little. It does not
 * wait for someone to fix it: it finds what works, records it, and asks for a missing capability instead of failing.
 */
export const ADAPT_INSTRUCTIONS = `Adapt to this environment. Your standing instructions and skills may have been written for a different setup. When a path, a command form, a tool or a site does not behave the way you expected, work out what does work and finish the goal with it: do not repeat a failing call. Then record the working way with self_adapt (your full notes: short, concrete, about this environment, never secrets), so you start there next time.
When you lack a tool or PC execution that the goal genuinely needs, ask for it once with capability_request and a one-line reason, then end your turn; the answer arrives as a message and granted tools are yours from the next step. A refusal that names what is allowed tells you the way that works; take it instead of retrying.`;

function requireActive(scope: Scope, name: string): void {
  if (scope.conversation.kind === "review") throw forbidden(`${name} does not run in a review conversation`);
  if (scope.ghost.state !== "active") throw forbidden(`${scope.ghost.name} is ${scope.ghost.state}`);
}

const PERSONA_LIMIT = 8192;

export function createSelfTools(core: Core): Extension {
  const selfPersona = defineTool({
    name: "self_persona",
    description: "Edit only your own standing persona when the owner explicitly asks. Replace an exact passage or append a short rule. Keep unrelated text; use self_adapt for local facts. Tool grants and settings are unchanged.",
    parameters: Type.Object({
      before: Type.Optional(Type.String({ minLength: 1, maxLength: PERSONA_LIMIT, description: "Unique exact passage, or omit to append" })),
      after: Type.String({ maxLength: PERSONA_LIMIT, description: "New text; empty removes the quoted passage" }),
      reason: Type.String({ minLength: 1, maxLength: 500 }),
    }, { additionalProperties: false }),
    replay: "safe",
    async execute(args, api) {
      try {
        const scope = scopeOf(core, api);
        requireActive(scope, "self_persona");
        const { conversation, ghost } = scope;
        const ledger = core.ledger;
        const input = ledger.setting<{ origin?: string; scopeId?: string | null }>(`context:${conversation.id}`, {});
        if (conversation.kind !== "direct" || conversation.scopeId != null || input.scopeId != null || input.origin !== "owner") {
          throw forbidden("Persona edits require an owner turn in a direct conversation outside projects");
        }
        const requestId = idFor(conversation.id, `${api.callId}:self-persona`);
        const digest = digestOf(args);
        const principal = `ghost:${ghost.id}`;
        return ledger.tx(() => {
          const receipt = ledger.request(requestId);
          if (receipt) {
            if (receipt.principal !== principal || receipt.digest !== digest) throw conflict("This call already has different input");
            return text(String(receipt.outcome.text));
          }
          const current = ghost.persona;
          let persona: string;
          if (args.before === undefined) {
            const addition = args.after.trim();
            if (!addition) throw invalid("Append non-empty text or quote the passage to remove");
            const separator = current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
            persona = current.trim() ? current + separator + addition : addition;
          } else {
            const at = current.indexOf(args.before);
            if (!args.before || at < 0 || current.indexOf(args.before, at + 1) >= 0) throw conflict("Quote one exact passage in the current persona");
            persona = current.slice(0, at) + args.after + current.slice(at + args.before.length);
          }
          if (persona.length > PERSONA_LIMIT) throw invalid("The persona would exceed 8192 characters");
          const reason = args.reason.trim();
          if (!reason) throw invalid("Give a short reason for the edit");
          if (persona !== current) {
            const command = { type: "ghost.update" as const, ghostId: ghost.id, persona };
            reviseConfiguration(core, { kind: "ghost", ghostId: ghost.id }, command, () => updateGhost(core, ghost.id, { persona }, conversation.id), reason);
          }
          const outcome = persona === current ? "Persona unchanged." : "Persona saved.";
          ledger.putRequest(requestId, principal, digest, { text: outcome });
          return text(outcome);
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const selfAdapt = defineTool({
    name: "self_adapt",
    description:
      "Rewrite your notes about working in this owner's environment: what works here (paths, command forms, tools, sites, habits) where it differs from your persona or skills. " +
      "Send the complete new notes, not a diff; your current notes are in your instructions. Keep only what changes how you work; never secrets. Notes do not change your tools.",
    parameters: Type.Object({
      notes: Type.String({ maxLength: ADAPTATION_MAX_CHARS, description: "Your full notes after this change; empty clears them" }),
      reason: Type.String({ minLength: 1, maxLength: 500, description: "What happened that made this change worth keeping, in the owner's language" }),
    }),
    replay: "safe",
    async execute(args, api) {
      try {
        const scope = scopeOf(core, api);
        requireActive(scope, "self_adapt");
        if (projectOf(core.ledger, scope.conversation, scope.work) !== null) throw forbidden("project conversations do not change unscoped adaptation notes");
        return text(await core.effects.run({ conversationId: scope.conversation.id, callId: api.callId, tool: "self_adapt", input: args, summary: "Update adaptation notes" }, async () => {
          const current = scopeOf(core, api);
          requireActive(current, "self_adapt");
          if (projectOf(core.ledger, current.conversation, current.work) !== null) throw forbidden("project conversations do not change unscoped adaptation notes");
          const saved = core.adaptations.set(scope.ghost.id, args.notes, "self", args.reason, scope.conversation.id);
          return saved.notes ? `Saved (revision ${saved.revision}); your next conversations start from these notes.` : "Cleared your notes.";
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const capabilityRequest = defineTool({
    name: "capability_request",
    description:
      "Ask for tools you lack or for PC execution (Works that run directly on the owner's Mac), when the goal genuinely needs them. " +
      "The main Ghost or the owner decides; their answer arrives as a message and granted tools are yours from your next step. Ask once, then end your turn instead of retrying.",
    parameters: Type.Object({
      tools: Type.Optional(GhostToolList),
      host_execution: Type.Optional(Type.Boolean({ description: "PC execution: Works of yours may run files and shell on the owner's Mac" })),
      reason: Type.String({ minLength: 1, maxLength: 1000, description: "What you need it for, in one or two plain sentences in the owner's language" }),
    }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = scopeOf(core, api);
        requireActive(scope, "capability_request");
        const ghost = scope.ghost;
        const tools = (args.tools ?? []).filter((tool) => !ghost.tools.includes(tool));
        const hostExecution = args.host_execution === true && !ghost.hostExecution;
        if (tools.length === 0 && !hostExecution) {
          const scoped = (args.tools ?? []).filter((tool) => scope.work?.toolScope && !scope.work.toolScope.includes(tool));
          if (scoped.length > 0) throw invalid(`you already hold ${scoped.join(", ")}; this Work's activity rule leaves them out, and only the owner changes that rule`);
          throw invalid(args.tools?.length || args.host_execution ? "you already hold everything you asked for; if a call is still refused, read the refusal: it names what is allowed" : "name the tools or host_execution you need");
        }
        const pending = core.ledger.pendingDecisions().find((decision) => {
          const asked = decision.proposal?.capability as CapabilityRequest | undefined;
          return decision.conversationId === scope.conversation.id && asked?.ghostId === ghost.id && tools.every((tool) => asked.tools.includes(tool)) && (!hostExecution || asked.hostExecution);
        });
        if (pending) return text(`You already asked for this (${pending.id}); the answer arrives as a message. End your turn or continue with what you can do now.`);
        const request: CapabilityRequest = { ghostId: ghost.id, tools, hostExecution };
        const labels = [...(hostExecution ? ["PC 직접 실행"] : []), ...tools];
        const opensMac = hostExecution || tools.some((tool) => (HOST_TOOLS as readonly GhostTool[]).includes(tool));
        const decision = core.decisions.ask(
          scope.conversation.id,
          `${ghost.name}에게 ${labels.join(", ")} 허용`.slice(0, 200),
          [args.reason.trim(), opensMac ? "허용하면 이 Ghost가 소유자의 Mac에서 파일·명령을 다룰 수 있습니다. 설정 › Ghost에서 언제든 되돌릴 수 있습니다." : "설정 › Ghost에서 언제든 되돌릴 수 있습니다."].join("\n\n"),
          [CAPABILITY_GRANT, CAPABILITY_DECLINE],
          idFor(scope.conversation.id, api.callId),
          { capability: request, review: { recommend: "answer", answer: CAPABILITY_GRANT, expiresAt: null } },
        );
        return text(`Asked (${decision.id}). The answer arrives as a message; end your turn now or continue with what you can do without it.`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  return defineExtension({ name: "ghost.self", tools: [selfPersona, selfAdapt, capabilityRequest] });
}
