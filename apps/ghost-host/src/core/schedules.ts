import type { Schedule, ScheduleSpec } from "@ghost/contract";
import type { Core } from "./core.ts";
import { CommandError, conflict, invalid } from "./errors.ts";
import { NotFound } from "../ledger/ledger.ts";
import { newId } from "./ids.ts";

/** Upper bound between ticks, so deadlines are enforced even without schedules. */
const MAX_TICK_MS = 30_000;

export function firstRun(spec: ScheduleSpec, now: number): number {
  if (spec.kind === "at") return spec.at;
  if (spec.startAt >= now) return spec.startAt;
  const periods = Math.ceil((now - spec.startAt) / (spec.seconds * 1000));
  return spec.startAt + periods * spec.seconds * 1000;
}

/** Fires schedules as conversation submissions and enforces Work deadlines. */
export class Schedules {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private pollingSources = false;

  constructor(private readonly core: Core) {}

  private get ledger() {
    return this.core.ledger;
  }

  /** A repeated `id` (from `idFor`) returns the schedule it already created. */
  create(input: { ghostId: string; conversationId?: string; prompt: string; spec: ScheduleSpec; id?: string }): Schedule {
    const existing = input.id ? this.ledger.findSchedule(input.id) : null;
    if (existing) return existing;
    const ghost = this.ledger.ghost(input.ghostId);
    const conversationId = input.conversationId ?? ghost.directConversationId;
    const conversation = this.ledger.conversation(conversationId);
    if (conversation.ghostId !== ghost.id || conversation.kind !== "direct") throw invalid("a schedule targets one of the Ghost's direct conversations");
    if (conversation.scopeId != null && this.ledger.scope(conversation.scopeId).state === "paused") throw conflict("프로젝트를 재개한 뒤 예약해 주세요.");
    const now = Date.now();
    if (input.spec.kind === "at" && input.spec.at <= now) throw invalid("the time is in the past");
    const schedule: Schedule = {
      id: input.id ?? newId(),
      ghostId: ghost.id,
      conversationId,
      prompt: input.prompt,
      spec: input.spec,
      nextAt: firstRun(input.spec, now),
      state: "active",
      createdAt: now,
    };
    this.ledger.tx(() => this.ledger.putSchedule(schedule));
    this.arm();
    return schedule;
  }

  update(scheduleId: string, change: { prompt?: string; spec?: ScheduleSpec; paused?: boolean }): Schedule {
    const schedule = this.ledger.schedule(scheduleId);
    if (schedule.state === "done") throw conflict("the schedule already finished");
    const spec = change.spec ?? schedule.spec;
    const paused = change.paused ?? schedule.state === "paused";
    if (!paused && this.core.singleGhost && !this.ledger.ghost(schedule.ghostId).isDefault) throw conflict('보관된 예약입니다. 다시 실행하려면 새 예약을 만드세요.');
    const next: Schedule = {
      ...schedule,
      prompt: change.prompt ?? schedule.prompt,
      spec,
      state: paused ? "paused" : "active",
      nextAt: paused ? schedule.nextAt : firstRun(spec, Date.now()),
    };
    this.ledger.tx(() => this.ledger.putSchedule(next));
    this.arm();
    return next;
  }

  delete(scheduleId: string) {
    this.ledger.schedule(scheduleId);
    this.ledger.tx(() => this.ledger.deleteSchedule(scheduleId));
  }

  start() {
    this.running = true;
    this.arm();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer ?? undefined);
    this.timer = null;
  }

  /** Re-arm after owner rule edits without starting a stopped scheduler. */
  refresh() { this.arm(); }

  private arm() {
    if (!this.running) return;
    clearTimeout(this.timer ?? undefined);
    const scheduleAt = this.ledger.nextScheduleAt();
    // Ignore an in-flight source poll's stale due timestamp, but keep scheduled
    // activities and bounded self-checks authoritative while transport waits.
    const activityAt = this.core.activities.nextDueAt(!this.pollingSources);
    // 퇴근 중에는 지난 예약 시각에 매 초 깨지 않도록 무시한다. 출근 전환은 duty 가 refresh 로 알린다.
    const next = !this.core.duty.onDuty() ? null : scheduleAt === null ? activityAt : activityAt === null ? scheduleAt : Math.min(scheduleAt, activityAt);
    const delay = next === null ? MAX_TICK_MS : Math.max(1000, Math.min(MAX_TICK_MS, next - Date.now()));
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  /** Fire due schedules once each, expire overdue Work, prune old events. */
  async tick(now = Date.now()) {
    try {
      this.core.works.expire(now);
      // 퇴근 중에는 새 일을 시작하지 않는다. 때가 된 예약 · 활동 규칙은 그대로 두었다가 출근하면 돈다. 기한 처리는 계속한다.
      const onDuty = this.core.duty.onDuty(now);
      if (onDuty) for (const schedule of this.ledger.dueSchedules(now)) await this.fire(schedule, now);
      this.ledger.pruneEvents(now);
      if (onDuty) {
        await this.core.activities.tickTimers(now);
        this.pollSources(now);
      }
      this.ledger.pruneHistory(now);
      this.ledger.prunePairings(now);
    } catch (error) {
      this.core.log("schedule tick failed", error);
    } finally {
      this.arm();
    }
  }

  private pollSources(now: number) {
    if (this.pollingSources) return;
    this.pollingSources = true;
    // tickSources owns its core lane (including shutdown draining); wrapping it
    // in that same lane would deadlock source polling behind itself.
    void this.core.activities.tickSources(now)
      .catch((error) => this.core.log("activity source tick failed", error))
      .finally(() => {
        this.pollingSources = false;
        this.arm();
      });
  }

  /** Submit first, then advance: a crash in between re-fires with the same request id, which Pi ignores. */
  private async fire(schedule: Schedule, now: number) {
    const at = schedule.nextAt!;
    const ghost = this.ledger.ghost(schedule.ghostId);
    if (ghost.state === "active") {
      try {
        const project = this.ledger.conversation(schedule.conversationId).scopeId;
        if (project != null && this.ledger.scope(project).state === "paused") throw conflict("프로젝트가 일시 중지되어 예약을 건너뜁니다.");
        await this.core.engine.submit(schedule.conversationId, {
          text: schedule.prompt,
          origin: "schedule",
          requestId: `schedule:${schedule.id}:${at}`,
        });
      } catch (error) {
        // A refusal (no model, no credential) is an outcome, not a crash: skip this occurrence.
        if (!(error instanceof CommandError) && !(error instanceof NotFound)) throw error;
        this.core.log(`schedule ${schedule.id} skipped`, error.message);
      }
    }
    const nextAt = schedule.spec.kind === "every" ? firstRun(schedule.spec, Math.max(now, at) + 1) : null;
    this.ledger.tx(() => this.ledger.putSchedule({ ...schedule, nextAt, state: nextAt === null ? "done" : "active" }));
  }
}
