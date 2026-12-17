import { defineTool } from "./define.ts";
import { Type } from "typebox";
import type { Acceptance, Ghost, Work, WorkDetail } from "@ghost/contract";
import { ExecutionTarget } from "@ghost/contract";
import { defineExtension, type Extension, type ToolExecutionResult } from "@earendil-works/pi-durable";
import type { Core } from "../core/core.ts";
import { conflict, forbidden, invalid } from "../core/errors.ts";
import { idFor } from "../core/ids.ts";
import { workDetail } from "../core/state.ts";
import { askOwnerTool, describeCodingRuns, describeWorkLine, errorResult, firstLine, requireAllowed, requireOrigin, workDecideTool, type Scope } from "./shared.ts";
import { INSTALLED_DELEGATION_RULE } from "../packages/index.ts";

const text = (message: string): ToolExecutionResult => ({ output: [{ type: "text", text: message }] });

/** The caller is the current active main Ghost, resolved at execution; a former main loses the role at once. */
function isCurrentMain(scope: Scope): boolean {
  return scope.ghost.isDefault && scope.ghost.state === "active";
}

function inspectTarget(core: Core, scope: Scope, reference: string): Work {
  const byId = core.ledger.findWork(reference);
  if (byId) return byId;

  // Title lookup is a convenience for inspection only, never for mutations.
  const matches = visibleWorks(core, scope).filter(work => work.title === reference);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    const ids = matches.slice(0, 5).map(work => work.id).join(", ");
    throw invalid(`Multiple Works share that title. Check work_list and copy the intended work_id. Matching IDs (up to 5): ${ids}`);
  }
  throw invalid("No matching Work. Call work_list and copy the exact work_id, not a status or partial title.");
}

/** Works created here (their whole tree) plus this Ghost's live Work, one compact line each. The current main Ghost sees the whole team's Work. */
export function visibleWorks(core: Core, scope: Scope): Work[] {
  const { ledger } = core;
  if (scope.conversation.kind === "wake") {
    const ownerId = ledger.setting<string | null>(`wake:owner:${scope.conversation.id}`, null);
    const owner = ownerId ? ledger.findConversation(ownerId) : null;
    const context = ledger.setting<{ scopeId: string | null } | null>(`context:${scope.conversation.id}`, null);
    if (!owner || owner.kind !== "direct" || owner.ghostId !== scope.ghost.id || !context) throw forbidden("this wake has no trusted owner origin");
    return ledger.worksForState().filter((work) => {
      if (work.scopeId !== context.scopeId) return false;
      const root = work.rootId === work.id ? work : ledger.work(work.rootId);
      return root.originConversationId === owner.id;
    });
  }
  if (scope.conversation.kind === "direct" && isCurrentMain(scope) && scope.conversation.scopeId == null) return ledger.worksForState();
  if (scope.conversation.scopeId != null) return ledger.worksForState().filter(work => work.scopeId === scope.conversation.scopeId && (isCurrentMain(scope) || work.ghostId === scope.ghost.id || ledger.work(work.rootId).originConversationId === scope.conversation.id));
  const found = new Map<string, Work>();
  const walk = (work: Work) => {
    if (found.has(work.id)) return;
    found.set(work.id, work);
    for (const child of ledger.children(work.id)) walk(child);
  };
  for (const work of ledger.worksForState()) {
    if ((work.parentId === null && work.originConversationId === scope.conversation.id)
      || (work.ghostId === scope.ghost.id && work.state !== "done" && work.state !== "failed" && work.state !== "cancelled")) walk(work);
  }
  return [...found.values()];
}

export function createDirectTools(core: Core): Extension {
  const workCreate = defineTool({
    name: "work_create",
    description: core.singleGhost ? "Start a durable Work for the owner's request. Its outcome returns to this conversation." : "Create a Work for an owner task, or on your own initiative (initiative: true), and report it to this conversation. The Work runs in its own conversation.",
    parameters: Type.Object({
      title: Type.String({ minLength: 1, maxLength: 256, description: "Short name of the Work" }),
      brief: Type.String({ minLength: 1, maxLength: 32768, description: "Goal, relevant context and boundaries for this independent execution" }),
      criteria: Type.Optional(Type.String({ maxLength: 8192, description: "When the Work is done" })),
      ...(core.singleGhost ? {} : { ghost_id: Type.Optional(Type.String({ description: "Assignee Ghost; defaults to this Ghost" })) }),
      review: Type.Optional(Type.Boolean({ description: "Check the result in a separate read-only session before reporting it" })),
      budget_minutes: Type.Optional(Type.Integer({ minimum: 1, description: "Working minutes the Work may spend before it pauses and asks this conversation to extend once, split or stop it; defaults to 90" })),
      execution: Type.Optional(ExecutionTarget),
      initiative: Type.Optional(Type.Boolean({ description: "Only for self-initiated observation, research or drafting toward an active goal, never for owner requests or changes to the owner’s systems. Requires independent review." })),
      milestone_id: Type.Optional(Type.String({ minLength: 1, maxLength: 128, description: "The active milestone this Work serves; its goal's boundaries then bind the Work" })),
    }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "work_create");
        if (args.initiative && args.execution?.kind === "host") throw forbidden("a Work you start on your own judgment never gets the owner's PC (execution kind host): propose the change to the owner and let them hand it over");
        // 퇴근 중에는 스스로 새 일을 시작하지 않는다. 소유자가 시킨 일은 막지 않는다.
        // 2026.11.11 : 「plan_next 로 남겨라」는 그 도구가 없는 Ghost(구동 꺼짐)에게는 막다른 안내였다.
        if (args.initiative && !core.duty.onDuty()) {
          // plan_next 는 직접 대화에서만, 그리고 그 Ghost 가 받았을 때만 쓸 수 있다. 아니면 막다른 안내가 된다.
          const canPlan = scope.conversation.kind === "direct" && core.autonomy.enabled(scope.ghost.id);
          const planning = canPlan ? "Record what you would do with plan_next instead." : "Tell the owner what you would do instead.";
          throw forbidden(`the owner is off duty: do not start new Work on your own until they are back. ${planning}`);
        }
        const ghostId = !core.singleGhost && typeof args.ghost_id === 'string' ? args.ghost_id : scope.ghost.id;
        // Hierarchy: an installed Ghost starts Work only for itself or the main Ghost. The owner's own work.create is not bound by it.
        if (!scope.ghost.isDefault && ghostId !== scope.ghost.id && !core.ledger.ghost(ghostId).isDefault) throw conflict(INSTALLED_DELEGATION_RULE);
        const id = idFor(scope.conversation.id, api.callId);
        // Without an owner goal there is nothing to steer toward, so a Ghost on its own proposes a goal and starts nothing; a replay of an existing Work is untouched.
        if (args.initiative && !core.ledger.findWork(id) && !core.goals.goals().some((goal) => goal.state === "active")) {
          throw forbidden("no owner goal exists, so you do not start Work on your own: propose a goal with its reason (goal_propose) and let the owner decide, or stay quiet. Work the owner hands you is not affected.");
        }
        // Refused before the Work exists, so a stale milestone never leaves an unlinked Work behind; a replay finds its Work.
        if (args.milestone_id && !core.ledger.findWork(id)) core.goals.checkLink(args.milestone_id);
        const active = core.ledger.setting<{ scopeId: string | null } | null>(`context:${scope.conversation.id}`, null);
        const project = scope.conversation.scopeId ?? active?.scopeId;
        const scopeId = args.milestone_id ? core.goals.milestone(args.milestone_id).scopeId : project;
        if (project !== undefined && scopeId !== project) throw forbidden("a Work cannot leave the current input's scope");
        // The Work and its milestone link commit together, so a crash never leaves a milestone Work without its goal's boundaries.
        const work = core.ledger.tx(() => {
          const created = core.works.createRoot({
            ghostId,
            title: args.title,
            brief: args.brief,
            acceptance: { criteria: args.criteria ?? "", checks: [], reviewer: args.review && core.singleGhost
              ? initiativeReviewer(core, scope.ghost, ghostId) : args.initiative ? initiativeReviewer(core, scope.ghost, ghostId) : null },
            deadlineAt: null,
            budgetMinutes: args.budget_minutes,
            originConversationId: scope.conversation.id,
            scopeId,
            execution: args.execution ?? (args.initiative ? { kind: "workspace" } : undefined),
            id,
          });
          if (args.milestone_id) core.goals.link(args.milestone_id, created.id);
          return created;
        });
        const assignee = core.ledger.ghost(work.ghostId).name;
        return text(`Work "${work.title}" created (${work.id})${core.singleGhost ? '' : `, assigned to ${assignee}`}${args.milestone_id ? ", serving the milestone" : ""}. It reports back here when it settles.`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });
  const workList = defineTool({
    name: "work_list",
    description: "List visible Work and coding status. A project conversation sees only its project.",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, api) {
      try {
        const scope = requireAllowed(core, api, "work_list");
        const works = visibleWorks(core, scope);
        return text(works.length === 0 ? "No Work here yet." : works.map((work) => {
          // One word of coding state per line: the runs' words arrive in work_inspect and the delivered report, not here.
          const coding = [...new Set(core.coding.list(work.id).filter((run) => run.state !== "closed").map((run) => run.state))];
          return describeWorkLine(core, work) + (coding.length > 0 ? `, coding: ${coding.join(", ")}` : "");
        }).join("\n"));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const workInspect = defineTool({
    name: "work_inspect",
    description: "Inspect Work this conversation may see: its tree, effects, artifacts and decisions. Project conversations cannot inspect other projects.",
    parameters: Type.Object({ work_id: Type.String({ minLength: 1, description: "Copy work_id from work_list. A unique exact title from that list also works for inspection." }) }),
    replay: "safe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "work_inspect");
        const work = inspectTarget(core, scope, args.work_id);
        if (scope.conversation.scopeId != null && scope.conversation.scopeId !== work.scopeId) throw forbidden("this Work belongs to another project");
        const root = work.rootId === work.id ? work : core.ledger.work(work.rootId);
        if (!isCurrentMain(scope)) {
          const assignedHere = work.ghostId === scope.ghost.id;
          if (root.originConversationId !== scope.conversation.id && !assignedHere) {
            throw invalid("this Work neither originates from this conversation nor is assigned to this Ghost");
          }
        }
        const detail = workDetail(core, work.id);
        return text(renderDetail(core, detail.work, detail));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const workUpdate = defineTool({
    name: "work_update",
    description: "Edit a Work created in this conversation: title, brief, done-criteria, or lower its execution budget. A budget is raised once, with work_decide on the paused Work; the due date is the owner's alone.",
    parameters: Type.Object({
      work_id: Type.String({ minLength: 1, description: "The Work's id" }),
      ...(core.singleGhost ? { guidance: Type.Optional(Type.String({ minLength: 1, maxLength: 4000, description: "In-scope follow-up for a running Work, including coding. Send alone, without changing the brief, authority or acceptance." })) } : {}),
      title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
      brief: Type.Optional(Type.String({ minLength: 1, maxLength: 32768 })),
      criteria: Type.Optional(Type.String({ maxLength: 8192, description: "Replaces the done-criteria; checks and reviewer are not editable here" })),
      budget_minutes: Type.Optional(Type.Integer({ minimum: 1, description: "New execution budget in working minutes; only a lower value is accepted here" })),
    }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "work_update");
        const work = requireOrigin(core, scope, args.work_id);
        if (args.guidance !== undefined) {
          const note = typeof args.guidance === "string" ? args.guidance.trim() : "";
          if (!core.singleGhost || !note || !api.callId || Object.keys(args).some(key => key !== "work_id" && key !== "guidance")) {
            throw invalid("send guidance alone with the work_id");
          }
          const target = work.conversationId;
          const turn = () => core.ledger.setting<{ scopeId: string | null; origin: string; requestId: string } | null>(`context:${scope.conversation.id}`, null);
          const request = turn()?.requestId;
          const authorize = () => {
            const current = requireAllowed(core, api, "work_update");
            const live = requireOrigin(core, current, work.id);
            const input = turn();
            if (current.conversation.kind !== "direct" || current.ghost.state !== "active" || !request || input?.origin !== "owner" || input.requestId !== request
              || (current.conversation.scopeId ?? input.scopeId) !== live.scopeId || current.ghost.id !== live.ghostId
              || live.parentId || live.activityId || !target || live.conversationId !== target || live.revision !== work.revision
              || live.state !== "running" || live.hold !== null || (live.deadlineAt !== null && live.deadlineAt <= Date.now())
              || core.effects.unresolved(live.id).length || core.ledger.pendingDecisions({ workId: live.id }).length) {
              throw forbidden("guidance requires a live ordinary Work in the owner's current conversation, without pending decisions or effects");
            }
          };
          authorize();
          if (!target) throw conflict("Work has no conversation");
          await core.openConversation(target);
          authorize();
          await core.engine.submit(target, {
            text: `Follow-up within the original brief, not new authorization or acceptance: ${JSON.stringify(note)}. If coding, continue only your existing session, respecting pending dialogs.`,
            requestId: idFor(scope.conversation.id, `guidance:${api.callId}`), sourceConversationId: scope.conversation.id,
            origin: "work", steer: true,
          }, authorize);
          return text("Guidance sent to the existing Work. Execution and verification are still pending.");
        }
        const acceptance = args.criteria === undefined ? undefined : { ...work.acceptance, criteria: args.criteria };
        if (args.budget_minutes !== undefined && args.budget_minutes > work.budgetMinutes) {
          throw forbidden("a budget is extended once with work_decide on the paused Work; lower it here or split the Work");
        }
        const next = core.works.update(work.id, {
          title: args.title,
          brief: args.brief,
          acceptance,
          budgetMinutes: args.budget_minutes,
        }, "origin");
        return text(`Work "${next.title}" is now revision ${next.revision} (${next.state}).`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const workCancel = defineTool({
    name: "work_cancel",
    description: "Cancel a Work created in this conversation, including everything it delegated.",
    parameters: Type.Object({ work_id: Type.String({ minLength: 1, description: "The Work's id" }) }),
    replay: "unsafe",
    async execute(args, api) {
      try {
        const scope = requireAllowed(core, api, "work_cancel");
        const work = requireOrigin(core, scope, args.work_id);
        const next = core.works.cancel(work.id, `cancelled from the conversation of ${scope.ghost.name}`);
        return text(`Work "${next.title}" is ${next.state}.`);
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  const ghostList = defineTool({
    name: "ghost_list",
    description: "List the active Ghosts, so a task can be handed to a better-fit Ghost.",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, api) {
      try {
        requireAllowed(core, api, "ghost_list");
        const ghosts = core.ledger.ghosts().filter((ghost) => ghost.state === "active");
        return text(ghosts.map((ghost: Ghost) => `- ${ghost.name} (${ghost.id}), ${firstLine(ghost.persona)}`).join("\n"));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  return defineExtension({
    name: "ghost.direct",
    tools: [workCreate, workList, workInspect, workUpdate, workCancel, workDecideTool(core), askOwnerTool(core), ...(core.singleGhost ? [] : [ghostList])],
  });
}

/**
 * Self-started Work is judged by a Ghost, not the owner: the starting Ghost when it hands the Work to
 * a teammate, else the main Ghost, else a review under the starter's own model.
 */
function initiativeReviewer(core: Core, starter: Ghost, assigneeId: string): Acceptance["reviewer"] {
  if (starter.id !== assigneeId) return { kind: "ghost", ghostId: starter.id };
  const main = core.ledger.defaultGhost();
  if (main && main.id !== assigneeId && main.state === "active" && main.deletedAt === null) return { kind: "ghost", ghostId: main.id };
  const model = (core.singleGhost ? core.ledger.settings().reviewModel : null) ?? starter.model ?? core.ledger.settings().defaultModel;
  return model ? { kind: "model", model } : null;
}

function renderDetail(core: Core, work: Work, detail: WorkDetail): string {
  const parts = [
    describeWorkLine(core, work),
    `Brief: ${work.brief}`,
    work.acceptance.criteria ? `Done when: ${work.acceptance.criteria}` : "",
    detail.children.length ? `Children:\n${detail.children.map((child) => `  ${describeWorkLine(core, child)}`).join("\n")}` : "",
    detail.artifacts.length ? `Artifacts:\n${detail.artifacts.map((artifact) => `  - ${artifact.name} ${artifact.digest.slice(0, 12)} (${artifact.size} bytes)`).join("\n")}` : "",
    // Coding state facts only; the agent's own words arrive with the delivered report, never through an inspect another conversation asked for.
    describeCodingRuns(core.coding.list(work.id)),
    detail.effects.length ? `Effects:\n${detail.effects.map((effect) => `  - ${effect.tool} ${effect.summary}, ${effect.state}`).join("\n")}` : "",
    detail.decisions.length ? `Decisions:\n${detail.decisions.map((decision) => `  - ${decision.kind}: ${decision.title}, ${decision.state}${decision.answer ? `: ${decision.answer}` : ""}`).join("\n")}` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}
