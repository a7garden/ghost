import { defineTool } from "./define.ts";
import { Type } from "typebox";
import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import type { Core } from "../core/core.ts";
import { PLAN_MAX_MINUTES, PLAN_MIN_MINUTES } from "../core/autonomy.ts";
import { wakeIsCurrent } from "../core/conversation-scope.ts";
import { forbidden, invalid } from "../core/errors.ts";
import { errorResult, scopeOf } from "./shared.ts";

export const DRIVE_OFF = `The owner switched off your self-directed drive: you act only when the owner writes or a Work or schedule wakes you. You have no plan_next; do not plan your own next look.`;

/** Fixed in direct conversations: a Ghost's own appointment with itself, kept by the Host. */
export function createAutonomyTools(core: Core): Extension {
  return defineExtension({
    name: "ghost.autonomy",
    tools: [defineTool({
      name: "plan_next",
      description: "Schedule the next read-only look, replacing the previous plan. A watched project's change can bring it forward.",
      parameters: Type.Object({
        after_minutes: Type.Optional(Type.Integer({ minimum: PLAN_MIN_MINUTES, maximum: PLAN_MAX_MINUTES, description: "Minutes from now" })),
        at: Type.Optional(Type.String({ minLength: 1, description: "Exact ISO 8601 time instead of after_minutes" })),
        intent: Type.String({ minLength: 1, maxLength: 1024, description: "What you will look at or do then, and why" }),
        watch_scope_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 8, description: "Project Scopes whose new commits should wake you earlier; replaces the watched list" })),
        ...(core.singleGhost ? {} : { ghost_id: Type.Optional(Type.String({ minLength: 1, description: "Main Ghost only: plan this teammate instead of yourself" })) }),
      }),
      replay: "safe",
      async execute(args, api) {
        try {
          const scope = scopeOf(core, api);
          if (scope.conversation.kind === "wake") {
            const current = core.ledger.setting<{ scopeId: string | null } | null>(`context:${scope.conversation.id}`, null);
            if (!current || !wakeIsCurrent(core.ledger, scope.conversation) || core.ledger.setting<string | null>(`wake:decision:${scope.conversation.id}`, null)) throw forbidden("plan_next requires a current self-directed wake");
            if (current.scopeId !== null && ((args.ghost_id && args.ghost_id !== scope.ghost.id) || args.watch_scope_ids?.some(id => id !== current.scopeId))) throw forbidden("a scoped wake may only plan itself in its current scope");
          } else if (scope.conversation.kind !== "direct" || scope.conversation.scopeId != null) {
            // The plan is the Ghost's own, kept in its own conversation; a project thread never re-plans the Ghost as a whole.
            throw forbidden("plan_next runs only in a direct conversation or a current self-directed wake");
          }
          if ((args.after_minutes === undefined) === (args.at === undefined)) throw invalid("give exactly one of after_minutes or at");
          const now = Date.now();
          const at = args.at === undefined ? now + args.after_minutes! * 60_000 : Date.parse(args.at);
          if (!Number.isFinite(at)) throw invalid("at must be an ISO 8601 time");
          const plan = await core.autonomy.plan(scope.ghost, !core.singleGhost && typeof args.ghost_id === 'string' ? args.ghost_id : scope.ghost.id, { at, intent: args.intent, watch: args.watch_scope_ids }, now);
          const who = plan.ghostId === scope.ghost.id ? "You" : core.ledger.ghost(plan.ghostId).name;
          return { output: [{ type: "text", text: `${who} will look again at ${new Date(plan.nextAt!).toISOString()}${plan.watch.length ? `, earlier if a watched project changes` : ""}.` }] };
        } catch (error) {
          return errorResult(error);
        }
      },
    })],
  });
}
