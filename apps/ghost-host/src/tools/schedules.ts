import { defineTool } from "./define.ts";
import { Type } from "typebox";
import type { Schedule } from "@ghost/contract";
import { defineExtension, type ToolExecutionResult } from "@earendil-works/pi-durable";
import type { Core } from "../core/core.ts";
import { invalid } from "../core/errors.ts";
import { idFor } from "../core/ids.ts";
import { errorResult, firstLine, requireAllowed, type Scope } from "./shared.ts";

const text = (message: string): ToolExecutionResult => ({ output: [{ type: "text", text: message }] });

function ownsSchedule(core: Core, scope: Scope, schedule: Schedule): boolean {
  if (schedule.ghostId !== scope.ghost.id) return false;
  const { conversation } = scope;
  if (conversation.scopeId == null) return core.ledger.findConversation(schedule.conversationId)?.scopeId == null;
  const ownerId = conversation.kind === "wake" ? core.ledger.setting<string | null>(`wake:owner:${conversation.id}`, null) : conversation.id;
  return schedule.conversationId === ownerId && core.ledger.findConversation(ownerId)?.scopeId === conversation.scopeId;
}

function scheduleSpec(at: string | undefined, everyMinutes: number | undefined) {
  if (at !== undefined && everyMinutes !== undefined) throw invalid("give either `at` or `every_minutes`, not both");
  if (at !== undefined) {
    const time = Date.parse(at);
    if (Number.isNaN(time)) throw invalid("`at` must be an ISO 8601 time");
    return { kind: "at", at: time } as const;
  }
  if (everyMinutes !== undefined) return { kind: "every", seconds: everyMinutes * 60, startAt: Date.now() } as const;
  throw invalid("give `at` for a one-off schedule or `every_minutes` for a repeating one");
}

export function createScheduleTools(core: Core) {
  const scheduleCreate = defineTool({
    name: "schedule_create",
    description: "Schedule this conversation to be woken with a prompt, once at a time or repeatedly.",
    parameters: Type.Object({
      prompt: Type.String({ minLength: 1, maxLength: 8192, description: "What this Ghost should do when woken" }),
      at: Type.Optional(Type.String({ description: "ISO 8601 time for a one-off wake" })),
      every_minutes: Type.Optional(Type.Integer({ minimum: 1, description: "Repeat interval in minutes" })),
    }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "schedule_create");
        if (scope.conversation.scopeId != null && scope.conversation.scopeId !== core.ledger.conversation(scope.conversation.id).scopeId) {
          throw invalid("Schedule this reminder in the project's own conversation so its scope survives the current turn.");
        }
        const spec = scheduleSpec(args.at, args.every_minutes);
        const schedule = core.schedules.create({ ghostId: scope.ghost.id, conversationId: scope.conversation.id, prompt: args.prompt, spec, id: idFor(scope.conversation.id, api.callId) });
        return text(`Schedule ${schedule.id} created; next run ${schedule.nextAt === null ? "never" : new Date(schedule.nextAt).toISOString()}.`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const scheduleList = defineTool({
    name: "schedule_list",
    description: "List schedules in the current conversation context.",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, api) {
      try {
        const scope = requireAllowed(core, api, "schedule_list");
        const schedules = core.ledger.schedules().filter(schedule => ownsSchedule(core, scope, schedule));
        return text(
          schedules.length === 0
            ? "No schedules."
            : schedules
                .map((schedule) => {
                  const spec =
                    schedule.spec.kind === "at"
                      ? `at ${new Date(schedule.spec.at).toISOString()}`
                      : `every ${schedule.spec.seconds / 60} minutes`;
                  return `- ${schedule.id}, ${spec}, ${schedule.state}, ${firstLine(schedule.prompt)}`;
                })
                .join("\n"),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const scheduleCancel = defineTool({
    name: "schedule_cancel",
    description: "Cancel a schedule in the current conversation context.",
    parameters: Type.Object({ schedule_id: Type.String({ minLength: 1 }) }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "schedule_cancel");
        const schedule = core.ledger.schedule(args.schedule_id);
        if (!ownsSchedule(core, scope, schedule)) throw invalid("that schedule belongs to another conversation");
        core.schedules.delete(schedule.id);
        return text(`Schedule ${schedule.id} cancelled.`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });
  return defineExtension({ name: "ghost.schedules", tools: [scheduleCreate, scheduleList, scheduleCancel] });
}
