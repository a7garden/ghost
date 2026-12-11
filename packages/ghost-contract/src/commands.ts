import { Type, type Static } from "typebox";
import { ActivityConfig, ConnectionConfig, ConnectionIconUrl } from "./autonomy.ts";
import { PolicyRule } from "./policy.ts";
import { McpServer } from "./mcp.ts";
import { DutyHours } from "./duty.ts";
import {
  ADAPTATION_MAX_CHARS,
  ApprovalPolicy,
  CallEngine,
  Limits,
  DocRef, DocRefs, ModelSlot, SlotName, Scope,
  MAX_WORK_BUDGET_MINUTES,
  OwnerLanguage,
  Acceptance,
  ArtifactRef,
  ExecutionTarget,
  FallbackList,
  GhostToolList,
  SkillList,
  SkillName,
  Id,
  Look,
  ModelInfo,
  ModelRef,
  ProviderKind,
  ScheduleSpec,
  Timestamp,
  GhostState,
  DeviceAlerts,
  nullable,
} from "./entities.ts";
import { GOAL_SIGNAL_MAX, GOAL_TEXT_MAX, GOAL_TITLE_MAX, GoalState } from "./goals.ts";

const command = <K extends string, P extends Parameters<typeof Type.Object>[0]>(type: K, properties: P) =>
  Type.Object({ type: Type.Literal(type), ...properties }, { additionalProperties: false });

const Text = (max: number) => Type.String({ minLength: 1, maxLength: max });
/** Working minutes a Work may spend before its origin is asked to extend, split or stop it. */
const WorkBudget = Type.Integer({ minimum: 1, maximum: MAX_WORK_BUDGET_MINUTES });
const DataUrl = Type.String({ pattern: "^data:image/(png|webp);base64,[A-Za-z0-9+/=]+$", maxLength: 8_000_000 });

/** Every mutation a client can request. Reads are plain GET routes. */
export const Command = Type.Union([
  // Conversations
  command("message.send", {
    conversationId: Id,
    text: Text(32768),
    attachments: Type.Optional(Type.Array(Type.Union([ArtifactRef, DocRef]), { maxItems: 32 })),
    scopeId: Type.Optional(nullable(Id)),
    /** The call this message is spoken in; the Host checks that call is live in this conversation. */
    callId: Type.Optional(Id),
  }),
  command("message.cancel", { conversationId: Id }),
  command("conversation.create", { ghostId: Type.Optional(Id), scopeId: Type.Optional(nullable(Id)), title: Type.Optional(Text(256)) }),
  command("conversation.update", {
    conversationId: Id,
    title: Type.Optional(Text(256)),
    model: Type.Optional(nullable(ModelRef)),
  }),

  // Work (맡긴 일)
  command("work.create", {
    ghostId: Type.Optional(Id),
    title: Text(256),
    brief: Text(32768),
    scopeId: Type.Optional(nullable(Id)),
    attachments: Type.Optional(DocRefs),
    slot: Type.Optional(nullable(SlotName)),
    retry: Type.Optional(nullable(Type.Object({ slot: SlotName }))),
    acceptance: Type.Optional(Acceptance),
    deadlineAt: Type.Optional(nullable(Timestamp)),
    budgetMinutes: Type.Optional(WorkBudget),
    execution: Type.Optional(ExecutionTarget),
    /** Direct conversation that receives the report; defaults to the Ghost's main direct conversation. */
    originConversationId: Type.Optional(Id),
  }),
  command("work.update", {
    workId: Id,
    title: Type.Optional(Text(256)),
    brief: Type.Optional(Text(32768)),
    acceptance: Type.Optional(Acceptance),
    deadlineAt: Type.Optional(nullable(Timestamp)),
    /** Replaces the execution budget; a Work paused by its budget continues when the new one leaves room. */
    budgetMinutes: Type.Optional(WorkBudget),
  }),
  command("work.cancel", { workId: Id }),
  /** Re-queue a failed or blocked root Work with its current brief. */
  command("work.resume", { workId: Id }),

  // Decisions
  command("decision.resolve", {
    decisionId: Id,
    outcome: Type.Union([Type.Literal("approve"), Type.Literal("deny"), Type.Literal("answer")]),
    answer: Type.Optional(Text(8192)),
  }),
  /** The owner hands a reversible decision to the main Ghost to settle now, instead of answering it (2026-11-11). */
  command("decision.delegate", { decisionId: Id }),
  /** Close a conversation question without answering, approving, or waking the Ghost. */
  command("decision.dismiss_question", { decisionId: Id }),

  // Ghosts
  /**
   * Install a package (`package`), or make a Ghost by hand (`name` and `persona`). With a package, every omitted
   * field comes from it and the Ghost records it as its source.
   */
  command("ghost.create", {
    package: Type.Optional(SkillName),
    name: Type.Optional(Text(128)),
    persona: Type.Optional(Type.String({ maxLength: 8192 })),
    model: Type.Optional(nullable(ModelRef)),
    look: Type.Optional(Look),
    /** Omit for the package's tools, or for a hand-made Ghost the installed-Ghost default; [] disables every optional tool. */
    tools: Type.Optional(GhostToolList),
    fallbacks: Type.Optional(FallbackList),
    skills: Type.Optional(SkillList),
    hostExecution: Type.Optional(Type.Boolean()),
    attachments: Type.Optional(DocRefs),
  }),
  command("ghost.update", {
    ghostId: Id,
    name: Type.Optional(Text(128)),
    persona: Type.Optional(Type.String({ maxLength: 8192 })),
    model: Type.Optional(nullable(ModelRef)),
    look: Type.Optional(Look),
    state: Type.Optional(GhostState),
    tools: Type.Optional(GhostToolList),
    fallbacks: Type.Optional(FallbackList),
    skills: Type.Optional(SkillList),
    hostExecution: Type.Optional(Type.Boolean()),
    attachments: Type.Optional(DocRefs),
  }),
  /** Re-apply the Ghost's package as it is now: persona, look, tools and skills. Model, PC execution, notes and memory stay. */
  command("ghost.apply_package", { ghostId: Id }),
  /** Remove a Ghost other than the main one. Past conversations and Works retain its identity. */
  command("ghost.delete", { ghostId: Id }),
  /** Edit or clear (empty notes) what a Ghost learned about this environment. */
  command("ghost.adapt", { ghostId: Id, notes: Type.String({ maxLength: ADAPTATION_MAX_CHARS }) }),
  command("sandbox.control", { ghostId: Id, action: Type.Union([Type.Literal("stop"), Type.Literal("reset")]) }),

  // Schedules
  command("schedule.create", {
    ghostId: Type.Optional(Id),
    conversationId: Type.Optional(Id),
    prompt: Text(8192),
    spec: ScheduleSpec,
  }),
  command("schedule.update", {
    scheduleId: Id,
    prompt: Type.Optional(Text(8192)),
    spec: Type.Optional(ScheduleSpec),
    paused: Type.Optional(Type.Boolean()),
  }),
  command("schedule.delete", { scheduleId: Id }),
  /** Switch a Ghost's self-directed drive on or off. */
  command("autonomy.set", { ghostId: Id, enabled: Type.Boolean() }),
  /** 원버튼 출근 · 퇴근. 시간표가 있으면 다음 시간표 경계까지만 유지된다. */
  command("duty.switch", { onDuty: Type.Boolean() }),
  /** 근무 시간표. null 이면 시간표 없이 원버튼으로만 바꾼다. */
  command("duty.hours", { hours: nullable(DutyHours) }),

  // Owner-approved standing delegations and account-scoped connections.
  command("connection.upsert", {
    connectionId: Type.Optional(Id), name: Text(128), config: ConnectionConfig,
    /** Catalog metadata saved with the connection; omit to preserve the previous values. */
    serviceId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    iconUrl: Type.Optional(nullable(ConnectionIconUrl)),
    /** Omit to preserve; null removes the stored credential. Never returned to clients. */
    credential: Type.Optional(nullable(Text(8192))),
  }),
  command("connection.delete", { connectionId: Id }),
  command("connection.test", { connectionId: Id }),
  command("mail.send", {
    connectionId: Id,
    to: Type.Array(Text(254), { minItems: 1, maxItems: 50 }),
    cc: Type.Optional(Type.Array(Text(254), { maxItems: 50 })),
    bcc: Type.Optional(Type.Array(Text(254), { maxItems: 50 })),
    subject: Type.String({ maxLength: 998 }),
    text: Type.String({ maxLength: 262144 }),
    replyTo: Type.Optional(Type.Object({ mailbox: Text(1024), uid: Type.Integer({ minimum: 1, maximum: 4294967295 }) }, { additionalProperties: false })),
  }),
  command("mail.update", {
    connectionId: Id, mailbox: Text(1024),
    uids: Type.Array(Type.Integer({ minimum: 1, maximum: 4294967295 }), { minItems: 1, maxItems: 500 }),
    action: Type.Union([Type.Literal("seen"), Type.Literal("unseen"), Type.Literal("flag"), Type.Literal("unflag"), Type.Literal("archive"), Type.Literal("trash"), Type.Literal("move")]),
    target: Type.Optional(Text(1024)),
  }),
  command("activity.create", { config: ActivityConfig }),
  command("activity.update", { activityId: Id, expectedRevision: Type.Integer({ minimum: 1 }), config: ActivityConfig }),
  command("activity.pause", { activityId: Id, paused: Type.Boolean(), cancelRunning: Type.Optional(Type.Boolean()) }),
  command("activity.delete", { activityId: Id }),
  command("activity.run", { activityId: Id, dryRun: Type.Optional(Type.Boolean()) }),
  command("activity.stop_all", { ghostId: Type.Optional(Id) }),

  // Documents
  command("scope.create", { ...Type.Omit(Scope, ["id", "createdAt", "updatedAt", "vaultPath", "state", "attachments", "limits"]).properties,
    vaultPath: Type.Optional(nullable(Text(4096))), state: Type.Optional(Scope.properties.state), attachments: Type.Optional(DocRefs), limits: Type.Optional(Type.Partial(Limits)) }),
  command("scope.update", { scopeId: Id, ...Type.Partial(Type.Omit(Scope, ["id", "createdAt", "updatedAt"])).properties }),
  command("scope.attach", { scopeId: Id, attachments: DocRefs }),
  command("scope.delete", { scopeId: Id }),
  /** Owner writes a page: new when `pageId` is null, otherwise an edit guarded by `expectedHash`. */
  command("document.save", {
    scopeId: Id,
    pageId: nullable(Type.String({ minLength: 1, maxLength: 256 })),
    expectedHash: nullable(Type.String({ minLength: 1, maxLength: 128 })),
    title: Text(512),
    body: Type.String({ maxLength: 1_048_576 }),
    profile: Type.Optional(Type.Union([Type.Literal("pdc-markdown/1"), Type.Literal("pdc-html/1")])),
  }),

  command("slot.set", { name: SlotName, ...ModelSlot.properties }),
  command("slot.delete", { name: SlotName }),
  command("limits.set", { scopeId: Type.Optional(nullable(Id)), limits: Type.Partial(Limits) }),
  command("rule.create", { ...Type.Omit(PolicyRule, ["id", "revision", "createdBy"]).properties }),
  command("rule.update", { ruleId: Id, ...Type.Partial(Type.Omit(PolicyRule, ["id", "revision", "createdBy"])).properties, scopeId: Type.Optional(nullable(PolicyRule.properties.scopeId)), ghostId: Type.Optional(nullable(PolicyRule.properties.ghostId)), triggerId: Type.Optional(nullable(PolicyRule.properties.triggerId)), reviewer: Type.Optional(nullable(PolicyRule.properties.reviewer)), maxPerDay: Type.Optional(nullable(PolicyRule.properties.maxPerDay)), maxAmount: Type.Optional(nullable(PolicyRule.properties.maxAmount)), autoResolve: Type.Optional(nullable(PolicyRule.properties.autoResolve)) }),
  command("rule.delete", { ruleId: Id }),
  command("mcp.create", { ...Type.Omit(McpServer, ["id", "createdAt", "updatedAt"]).properties }),
  command("mcp.update", { serverId: Id, ...Type.Partial(Type.Omit(McpServer, ["id", "createdAt", "updatedAt"])).properties }),
  command("mcp.delete", { serverId: Id }),
  command("config.revert", { revisionId: Id }),

  // Avatars
  command("avatar.create", {
    name: Text(128),
    description: Type.String({ maxLength: 2048 }),
    image: DataUrl,
    design: Type.Optional(nullable(Type.Record(Type.String(), Type.Unknown()))),
  }),
  command("avatar.delete", { avatarId: Id }),

  // Voice calls
  /** Start a call to a Ghost; without `engine` the owner's default engine is used. One call at a time. */
  command("call.start", { ghostId: Id, engine: Type.Optional(CallEngine) }),
  /** The engine connected on this client; connecting → active. Repeating it changes nothing. */
  command("call.activate", { callId: Id }),
  /** Hang up. Ending an ended call changes nothing. */
  command("call.end", { callId: Id }),
  command("voice.set", { engine: Type.Optional(CallEngine), voice: Type.Optional(Text(64)) }),

  // Settings and providers
  command("settings.update", { toolSearchThreshold: Type.Optional(Type.Integer({ minimum: 1, maximum: 1024 })), defaultSlot: Type.Optional(nullable(SlotName)), defaultModel: Type.Optional(nullable(ModelRef)), defaultFallbacks: Type.Optional(FallbackList), noFallbackGhosts: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256 })), reviewModel: Type.Optional(nullable(ModelRef)), memoryModel: Type.Optional(nullable(ModelRef)), nextMessageSuggestions: Type.Optional(Type.Boolean()), suggestionModel: Type.Optional(nullable(ModelRef)), ownerLanguage: Type.Optional(OwnerLanguage), approvals: Type.Optional(ApprovalPolicy), limits: Type.Optional(Type.Partial(Limits)) }),
  command("provider.upsert", {
    id: Type.String({ pattern: "^[a-z0-9][a-z0-9_-]{0,63}$" }),
    kind: ProviderKind,
    name: Text(128),
    baseUrl: Type.Optional(nullable(Type.String({ maxLength: 2048 }))),
    models: Type.Array(ModelInfo, { maxItems: 256 }),
    /** Omit to keep the stored credential; null removes it. */
    apiKey: Type.Optional(nullable(Type.String({ minLength: 1, maxLength: 4096 }))),
  }),
  command("provider.delete", { providerId: Id }),

  // Devices
  command("device.pairing_start", {}),
  command("device.update", { deviceId: Id, name: Type.Optional(Text(128)) }),
  command("device.revoke", { deviceId: Id }),
  /** Device principal only. */
  command("device.push_register", {
    token: Type.String({ pattern: "^[a-f0-9]{16,256}$" }),
    environment: Type.Union([Type.Literal("sandbox"), Type.Literal("production")]),
  }),
  /** Device principal only; replaces this device's whole alert preference set. */
  command("device.alerts_update", { alerts: DeviceAlerts }),

  // Notifications
  command("notification.read", { notificationIds: Type.Array(Id, { minItems: 1, maxItems: 500 }) }),

  // Goals: long-term team directions and the milestone line under each
  command("goal.create", {
    scopeId: Type.Optional(nullable(Id)),
    title: Text(GOAL_TITLE_MAX),
    why: Type.Optional(Type.String({ maxLength: GOAL_TEXT_MAX })),
    boundaries: Type.Optional(Type.String({ maxLength: GOAL_TEXT_MAX })),
    signal: Type.Optional(Type.String({ maxLength: GOAL_SIGNAL_MAX })),
  }),
  /** Edit, pause, resume or close. Closing drops its open milestones. */
  command("goal.update", {
    goalId: Id,
    title: Type.Optional(Text(GOAL_TITLE_MAX)),
    why: Type.Optional(Type.String({ maxLength: GOAL_TEXT_MAX })),
    boundaries: Type.Optional(Type.String({ maxLength: GOAL_TEXT_MAX })),
    signal: Type.Optional(Type.String({ maxLength: GOAL_SIGNAL_MAX })),
    state: Type.Optional(GoalState),
  }),
  /** The owner settles a milestone: done needs no linked Work from the owner; dropped keeps the reason. */
  command("milestone.update", {
    milestoneId: Id,
    state: Type.Union([Type.Literal("done"), Type.Literal("dropped")]),
    outcome: Type.Optional(Type.String({ maxLength: GOAL_TEXT_MAX })),
  }),
]);
export type Command = Static<typeof Command>;
export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

/** Commands a paired device may not send; a device may still revoke its own id. */
export const OWNER_ONLY_COMMANDS: readonly CommandType[] = ["device.pairing_start", "device.update", "device.revoke"];

export const CommandRequest = Type.Object({
  /** Client-chosen UUID; a retry with the same id and bytes returns the original outcome. */
  requestId: Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }),
  command: Command,
});
export type CommandRequest = Static<typeof CommandRequest>;

export const ErrorCode = Type.Union([
  Type.Literal("invalid"),
  Type.Literal("not_found"),
  Type.Literal("forbidden"),
  Type.Literal("conflict"),
  Type.Literal("unavailable"),
  Type.Literal("internal"),
]);
export type ErrorCode = Static<typeof ErrorCode>;

export const ApiError = Type.Object({ code: ErrorCode, message: Type.String() });
export type ApiError = Static<typeof ApiError>;

export const CommandResponse = Type.Union([
  Type.Object({ ok: Type.Literal(true), result: Type.Record(Type.String(), Type.Unknown()) }),
  Type.Object({ ok: Type.Literal(false), error: ApiError }),
]);
export type CommandResponse = Static<typeof CommandResponse>;
