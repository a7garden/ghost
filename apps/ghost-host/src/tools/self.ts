import { defineTool } from "./define.ts";
import { Type } from "typebox";
import { CAPABILITY_DECLINE, CAPABILITY_GRANT, GhostToolList, HOST_TOOLS, type CapabilityRequest, type GhostTool } from "@ghost/contract";
import { defineExtension, type Extension, type ToolExecutionResult } from "@earendil-works/pi-durable";
import type { Core } from "../core/core.ts";
import { updateGhost } from "../core/commands.ts";
import { reviseConfiguration } from "../core/configuration.ts";
import { conflict, forbidden, invalid } from "../core/errors.ts";
import { digestOf, idFor } from "../core/ids.ts";
import { errorResult, scopeOf, type Scope } from "./shared.ts";

const text = (message: string): ToolExecutionResult => ({ output: [{ type: "text", text: message }] });

function requireActive(scope: Scope, name: string): void {
  if (scope.conversation.kind === "review") throw forbidden(`${name} does not run in a review conversation`);
  if (scope.ghost.state !== "active") throw forbidden(`${scope.ghost.name} is ${scope.ghost.state}`);
}

const PERSONA_LIMIT = 8192;

export function createSelfTools(core: Core): Extension {
  const selfPersona = defineTool({
    name: "self_persona",
    description: "Update standing instructions only at the owner's explicit request. Do not invent a personality or infer preferences. Replace an exact passage or append a short rule. Keep unrelated text; use memory for local facts. Tool grants and settings are unchanged.",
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
            if (!args.before || at < 0 || current.indexOf(args.before, at + 1) >= 0) throw conflict("Quote one exact passage in the current instructions");
            persona = current.slice(0, at) + args.after + current.slice(at + args.before.length);
          }
          if (persona.length > PERSONA_LIMIT) throw invalid("The instructions would exceed 8192 characters");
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

  return defineExtension({ name: "ghost.self", tools: [selfPersona, capabilityRequest] });
}
