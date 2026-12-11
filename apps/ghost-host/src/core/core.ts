import { APP_GHOST_TOOLS, DEFAULT_GHOST_TOOLS, type ArtifactRef, type DocRef, type Conversation, type Ghost, type Notification } from "@ghost/contract";
import type { Ledger } from "../ledger/ledger.ts";
import type { CodingSessionsPort } from "../coding/ports.ts";
import { CodingRuns } from "./coding.ts";
import { checkAttachments } from "./configuration.ts";
import { Decisions } from "./decisions.ts";
import { Effects } from "./effects.ts";
import { conflict, invalid } from "./errors.ts";
import { idFor, newId } from "./ids.ts";
import type { SandboxEnvFactory } from "../integrations/ports.ts";
import type { ArtifactStore, Engine, EngineEvents, RunEnd, SandboxControl, Secrets } from "./ports.ts";
import { Schedules } from "./schedules.ts";
import { isTerminal, Works } from "./works.ts";
import { Quota, Repeats } from "./budget.ts";
import { ProviderCatalog } from "../integrations/provider-catalog.ts";
import { CodexCatalog } from "../integrations/codex-catalog.ts";
import { Activities } from "./activities.ts";
import type { ActivitySourcePort } from "../integrations/activity-sources.ts";
import { Autonomy, type AutonomyDeps } from "./autonomy.ts";
import { DutyClock } from "./duty.ts";
import { Team } from "./team.ts";
import { Goals, ownerMessageKey } from "./goals.ts";
import { Calls } from "./calls.ts";
import { GhostPackages } from "../packages/index.ts";
import type { SourceStore } from "../stores/sources.ts";
import { boundScope } from "./conversation-scope.ts";
import { enterSingleGhost, requireLiveIdentity } from "./single-ghost.ts";


export interface CoreDeps {
  ledger: Ledger;
  artifacts: ArtifactStore;
  /** Sandbox control; `stageInputs` copies a settled child's artifacts into its parent's workspace; `release` frees a settled Work's container. */
  sandbox: SandboxControl & Partial<Pick<SandboxEnvFactory, "stageInputs" | "release" | "workspacePath" | "validateExecution" | "shellEgress">>;
  secrets: Secrets;
  catalog?: ProviderCatalog;
  codexCachePath?: string;
  activitySources?: ActivitySourcePort;
  log?: (message: string, detail?: unknown) => void;
  /** Git readers for the self-directed drive; tests substitute them. */
  autonomy?: AutonomyDeps;
  /** Snapshots of pages read for Ghosts, so citations can be checked; null leaves citation checks failing closed. */
  sources?: SourceStore | null;
  /** Owner package root (`<state root>/ghost-packages`); null offers built-in packages only. */
  packagesRoot?: string | null;
  /** Served Hosts accept one live identity. Low-level legacy fixtures can still read the old contract. */
  singleGhost?: boolean;
}

/**
 * The host's rules. Every change is a synchronous ledger transaction followed by
 * idempotent engine calls; `reconcile` can always re-derive those calls from the
 * ledger, which is what makes restarts safe.
 */
export class Core implements EngineEvents {
  readonly ledger: Ledger;
  readonly singleGhost: boolean;
  readonly artifacts: ArtifactStore;
  readonly sandbox: SandboxControl & Partial<Pick<SandboxEnvFactory, "stageInputs" | "release" | "workspacePath" | "validateExecution" | "shellEgress">>;
  readonly secrets: Secrets;
  readonly catalog: ProviderCatalog;
  readonly codexCatalog: CodexCatalog;
  readonly works: Works;
  readonly coding: CodingRuns;
  readonly effects: Effects;
  readonly decisions: Decisions;
  readonly schedules: Schedules;
  readonly activities: Activities;
  readonly autonomy: Autonomy;
  readonly team: Team;
  /** Long-term team directions and their milestone lines. */
  readonly goals: Goals;
  /** Voice calls: lifecycle and limits; engines register themselves. */
  readonly calls: Calls;
  /** 출근 · 퇴근. 퇴근 중에는 Ghost 가 스스로 새 일을 시작하지 않는다. */
  readonly duty: DutyClock;
  /** Provider quota waits and deferred admissions (R1), and the repeat guard's counters (R8). */
  readonly quota: Quota;
  readonly repeats: Repeats;
  readonly activitySources: ActivitySourcePort | null;
  readonly sources: SourceStore | null;
  /** Installable packages: the built-ins plus the owner's `GHOST.md` files. */
  readonly packages: GhostPackages;
  readonly log: (message: string, detail?: unknown) => void;
  private codingSessionsRef: CodingSessionsPort | null = null;
  private engineRef: Engine | null = null;
  private readonly lanes = new Map<string, Promise<void>>();
  private readonly unsubscribeLedgerEvents: () => void;

  constructor(deps: CoreDeps) {
    this.ledger = deps.ledger;
    this.singleGhost = deps.singleGhost ?? false;
    this.artifacts = deps.artifacts;
    this.sandbox = deps.sandbox;
    this.secrets = deps.secrets;
    this.catalog = deps.catalog ?? new ProviderCatalog();
    this.codexCatalog = new CodexCatalog({
      catalog: this.catalog,
      secrets: this.secrets,
      providers: () => this.ledger.settings().providers,
      cachePath: deps.codexCachePath,
    });
    this.log = deps.log ?? ((message, detail) => console.error(`[core] ${message}`, detail ?? ""));
    this.works = new Works(this);
    this.coding = new CodingRuns(this);
    this.effects = new Effects(this);
    this.decisions = new Decisions(this);
    this.schedules = new Schedules(this);
    this.activitySources = deps.activitySources ?? null;
    this.sources = deps.sources ?? null;
    this.packages = new GhostPackages(deps.packagesRoot ?? null);
    this.activities = new Activities(this, this.activitySources);
    this.autonomy = new Autonomy(this, deps.autonomy);
    this.team = new Team(this);
    this.goals = new Goals(this);
    this.calls = new Calls(this);
    this.duty = new DutyClock(this);
    this.quota = new Quota(this);
    this.repeats = new Repeats();
    // 출근하면 퇴근 중에 때가 된 예약 · 활동 규칙 · 자율 깨우기를 바로 돌린다. 퇴근하면 예약 타이머를 다시 맞춘다.
    this.duty.onChange((onDuty) => {
      this.schedules.refresh();
      if (onDuty) void this.autonomy.tick().catch((error) => this.log("autonomy tick after duty change failed", error));
    });
    const grants = new Map(this.ledger.ghosts().map((ghost) => [ghost.id, ghost]));
    this.unsubscribeLedgerEvents = this.ledger.subscribe((event) => {
      if (event.data.type === "work") {
        const work = event.data.work;
        if (work.execution?.kind === "host" && isTerminal(work) && this.sandbox.release) {
          // Start cancellation now, not behind a Work lane that may itself be awaiting PC I/O.
          const released = this.sandbox.release(work);
          void this.lane(`execution:${work.id}`, () => released);
        }
        return;
      }
      if (event.data.type !== "ghost") return;
      const ghost = event.data.ghost;
      const previous = grants.get(ghost.id);
      grants.set(ghost.id, ghost);
      if (previous) {
        const revokedPC = previous.hostExecution && !ghost.hostExecution;
        const removedTools = previous.tools.filter((tool) => !ghost.tools.includes(tool) && !(this.singleGhost && tool === 'ghost_list'));
        for (const work of this.ledger.worksInState("queued", "running", "waiting", "verifying", "blocked")) {
          if (work.ghostId !== ghost.id) continue;
          const revokedTool = removedTools.some((tool) => !work.toolScope || work.toolScope.includes(tool));
          const revokedExecution = revokedPC && work.execution?.kind === "host";
          if (revokedExecution || revokedTool || ghost.deletedAt !== null) {
            this.works.cancel(work.id, revokedExecution ? "owner revoked direct PC execution" : "owner revoked Work tool authority");
          }
        }
      }
      if (!this.singleGhost) this.refreshRosters();
    });
  }

  get engine(): Engine {
    if (!this.engineRef) throw new Error("engine not attached");
    return this.engineRef;
  }

  attach(engine: Engine) {
    this.engineRef = engine;
  }

  get codingSessions(): CodingSessionsPort | null {
    return this.codingSessionsRef;
  }

  setCodingSessions(sessions: CodingSessionsPort | null): void {
    this.codingSessionsRef = sessions;
  }

  /**
   * Run async follow-up work for one key at a time, in order, and return its outcome to
   * the caller. The lane itself survives a failure.
   */
  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    this.ledger.afterCommit(() => {
      const previous = this.lanes.get(key) ?? Promise.resolve();
      const result = previous.then(task);
      const settled = result.then(
        () => {},
        () => {},
      );
      this.lanes.set(key, settled);
      void result.then(resolve, reject);
      void settled.finally(() => {
        if (this.lanes.get(key) === settled) this.lanes.delete(key);
      });
    }, () => reject(new Error("ledger transaction rolled back before engine work")));
    return promise;
  }

  /** Fire-and-forget `run`: failures are logged and the next reconcile pass retries from ledger state. */
  lane(key: string, task: () => Promise<void>): Promise<void> {
    return this.run(key, task).catch((error) => this.log(`lane ${key} failed`, error));
  }

  /** Wait until every queued lane task has finished. For tests and shutdown. */
  async idle() {
    while (this.lanes.size > 0) await Promise.all([...this.lanes.values()]);
  }

  /** True while any lane task is queued or running. */
  hasQueuedLanes(): boolean {
    return this.lanes.size > 0;
  }

  /**
   * Startup: settle interrupted effects, finish interrupted decision follow-ups and reports,
   * then re-derive engine actions for every live object.
   */
  async start() {
    if (this.singleGhost) await enterSingleGhost(this);
    this.coding.recover();
    this.calls.recover();
    this.effects.recoverInterrupted();
    this.effects.returnSelfCheckable();
    await this.quota.start();
    for (const ghost of this.ledger.ghosts()) if (ghost.state !== "retired") await this.openConversation(ghost.directConversationId);
    await this.decisions.recover();
    for (const work of this.ledger.worksInState("queued", "running", "waiting", "verifying")) this.works.kick(work.id);
    this.works.recover();
    this.engine.resume();
    this.schedules.start();
    this.decisions.start();
    this.duty.start();
    this.coding.watch();
  }

  stop() {
    this.unsubscribeLedgerEvents();
    this.coding.stop();
    this.calls.stop();
    this.quota.stop();
    this.duty.stop();
    this.schedules.stop();
    this.activities.stop();
    this.decisions.stop();
  }

  // Engine events

  activity(conversationId: string, busy: boolean, at: number, ended?: RunEnd) {
    const conversation = this.ledger.findConversation(conversationId);
    if (!conversation) return;
    this.ledger.tx(() => this.ledger.putConversation({ ...conversation, busy, lastActivityAt: at }));
    if (conversation.kind === "work" && conversation.workId) this.works.codingActivity(conversation.workId, at);
    if (busy) return;
    // A quota-ended turn is not the Ghost stopping: no nudge, no failure, and a review does not fall back to the owner.
    if (ended?.quota) {
      if (conversation.kind === "work" && conversation.workId) this.works.holdForQuota(conversation.workId, true);
      return;
    }
    if (conversation.kind === "work" && conversation.workId) this.works.onIdle(conversation.workId);
    if (conversation.kind === "review" && conversation.workId) this.works.onReviewIdle(conversation.workId, conversation.id);
  }

  // Ghosts and conversations

  /**
   * Create a Ghost with its main direct conversation. The main Ghost starts from the full default
   * tool set; every other Ghost starts from the installed-Ghost set without system configuration.
   * `id` comes from a tool call when the main Ghost creates one, so a replayed call finds the Ghost it made.
   */
  createGhost(input: Pick<Ghost, "name" | "persona"> & Partial<Pick<Ghost, "id" | "model" | "look" | "isDefault" | "tools" | "fallbacks" | "skills" | "hostExecution" | "attachments" | "source">>): Ghost {
    if (input.id) {
      const existing = this.ledger.ghosts().find((ghost) => ghost.id === input.id);
      if (existing) return existing;
    }
    checkAttachments(this, input.attachments ?? []);
    if (this.singleGhost && this.ledger.defaultGhost()) throw conflict('Ghost already exists');
    const now = Date.now();
    const id = input.id ?? newId();
    const conversationId = input.id ? idFor(input.id, "direct") : newId();
    const isDefault = input.isDefault ?? this.ledger.defaultGhost() === null;
    const ghost: Ghost = {
      id,
      name: input.name,
      persona: input.persona,
      look: input.look ?? { avatarId: null },
      model: input.model ?? null,
      isDefault,
      state: "active",
      tools: input.tools ?? [...(isDefault ? DEFAULT_GHOST_TOOLS : APP_GHOST_TOOLS)],
      fallbacks: input.fallbacks ?? [],
      skills: input.skills ?? [],
      attachments: input.attachments ?? [],
      hostExecution: input.hostExecution ?? false,
      deletedAt: null,
      directConversationId: conversationId,
      createdAt: now,
      updatedAt: now,
      source: input.source ?? null,
    };
    this.ledger.tx(() => {
      this.ledger.putGhost(ghost);
      this.ledger.putConversation(this.newConversation(id, "direct", null, ghost.name, conversationId, now));
    });
    void this.lane(`conversation:${conversationId}`, () => this.openConversation(conversationId));
    return ghost;
  }

  createDirectConversation(ghostId: string | undefined, title: string | undefined, scopeId: string | null = null): Conversation {
    const ghost = requireLiveIdentity(this, ghostId);
    if (ghost.state !== "active" || ghost.deletedAt !== null) throw conflict(`${ghost.name} is not active`);
    const project = scopeId === null ? null : this.ledger.scope(scopeId);
    if (project?.state === "paused") throw conflict("the project is paused");
    const conversation = { ...this.newConversation(ghost.id, "direct", null, title ?? ghost.name), scopeId };
    this.ledger.tx(() => this.ledger.putConversation(conversation));
    void this.lane(`conversation:${conversation.id}`, () => this.openConversation(conversation.id));
    return conversation;
  }

  newConversation(ghostId: string, kind: Conversation["kind"], workId: string | null, title: string, id = newId(), now = Date.now()): Conversation {
    return { id, ghostId, kind, workId, title, model: null, busy: false, createdAt: now, lastActivityAt: now };
  }

  /** (Re)apply a conversation's agent from current ledger rows. */
  async openConversation(conversationId: string) {
    const conversation = this.ledger.conversation(conversationId);
    const ghost = this.ledger.ghost(conversation.ghostId);
    const work = conversation.workId ? this.ledger.work(conversation.workId) : null;
    await this.engine.open({ conversation, ghost, work });
  }

  /** Re-open every live conversation of a Ghost after its persona, model, grants or notes changed; `except` keeps the caller's own run. */
  refreshGhost(ghostId: string, except?: string) {
    for (const conversation of this.ledger.conversations({ ghostId })) {
      if (conversation.id === except) continue;
      if (conversation.kind !== "direct" && conversation.workId) {
        const work = this.ledger.work(conversation.workId);
        if (["done", "failed", "cancelled"].includes(work.state)) continue;
      }
      void this.lane(`conversation:${conversation.id}`, () => this.openConversation(conversation.id));
    }
  }

  /**
   * Re-open the idle live work conversations of Ghosts that hold `delegate`, so the delegation roster in
   * their instructions reflects the Ghost that just changed. A running conversation is left alone: re-opening
   * mid-run would reset a fallback model and the prompt cache, and its next turn reconfigures anyway.
   */
  private refreshRosters() {
    const holds = new Map<string, boolean>();
    for (const work of this.ledger.worksInState("queued", "running", "waiting", "verifying")) {
      if (!work.conversationId) continue;
      let delegates = holds.get(work.ghostId);
      if (delegates === undefined) holds.set(work.ghostId, (delegates = this.ledger.ghost(work.ghostId).tools.includes("delegate")));
      if (!delegates) continue;
      const conversation = this.ledger.findConversation(work.conversationId);
      if (!conversation || conversation.busy) continue;
      void this.lane(`conversation:${conversation.id}`, () => this.openConversation(conversation.id));
    }
  }

  /** Submit an owner message; rejects when the engine refuses it (no model, no credential). */
  sendMessage(conversationId: string, text: string, requestId: string, attachments: (ArtifactRef | DocRef)[] = [], requestedScope?: string | null, callId: string | null = null): Promise<void> {
    const conversation = this.ledger.conversation(conversationId);
    if (conversation.kind !== "direct") throw invalid("owner messages go to direct conversations; edit a Work to steer it");
    const scopeId = boundScope(conversation, requestedScope);
    if (conversation.scopeId != null && this.ledger.scope(conversation.scopeId).state === "paused") throw conflict("프로젝트를 재개한 뒤 메시지를 보내 주세요.");
    if (conversation.scopeId != null && attachments.some(ref => "kind" in ref && ref.kind === "page" && ref.scopeId !== scopeId)) throw invalid("the attachment belongs to another project");
    const ghost = requireLiveIdentity(this, conversation.ghostId);
    if (ghost.deletedAt !== null) throw conflict(`${ghost.name} was deleted`);
    if (conversation.scopeId != null && ghost.state !== "active") throw conflict("Ghost를 재개한 뒤 메시지를 보내 주세요.");
    if (callId !== null) this.calls.requireLive(callId, conversationId);
    this.ledger.tx(() => this.ledger.putSetting(ownerMessageKey(ghost.id), Date.now()));
    return this.run(`conversation:${conversationId}`, () =>
      // A spoken turn must still belong to a live call when the engine finally admits it, and is never quota-held past the call.
      this.engine.submit(conversationId, { text, origin: "owner", requestId: `owner:${requestId}`, attachments: attachments.filter((ref): ref is ArtifactRef => "digest" in ref), docAttachments: attachments.filter((ref): ref is DocRef => "kind" in ref), scopeId, ...(callId === null ? {} : { callId }) }, callId === null ? undefined : () => void this.calls.requireLive(callId, conversationId)),
    );
  }

  // Notifications

  /** Insert a notification once; `id` is deterministic so repeats are ignored. */
  notify(notification: Omit<Notification, "createdAt" | "readAt">) {
    if (this.ledger.findNotification(notification.id)) return;
    this.ledger.putNotification({ ...notification, createdAt: Date.now(), readAt: null });
  }
}
