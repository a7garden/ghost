import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { setTimeout as delay } from "node:timers/promises";
import { JobLog } from "./job-log.ts";
import { invalid, forbidden } from "../core/errors.ts";
import { failureKind } from "../core/tool-failure.ts";

export interface JobReceipt {
  id: string; turn: number; started: number; ended?: number;
  status: "running" | "passed" | "failed" | "cancelled" | "timeout" | "interrupted";
  exitCode: number | null; outputBytes: number;
  verification?: ReturnType<JobLog["verify"]>;
}

type Runner = (command: string, timeout: number, signal: AbortSignal, data: (chunk: Buffer) => void) => Promise<number | null>;
type Job = {
  receipt: JobReceipt; controller: AbortController; done: Promise<void>; log?: JobLog; reported: boolean; join: boolean;
};

function view(job: Job, log = false) {
  const r = job.receipt;
  return { ...r, elapsedMs: r.status === "interrupted" ? null : (r.ended ?? Date.now()) - r.started,
    ...(log ? job.log?.view() ?? { logUnavailable: true } : {}) };
}

/** Owned by one session. Only this turn's live authority can start or keep a process. */
export class CodingJobs {
  private jobs = new Map<string, Job>();
  private joinedTurn?: number;

  constructor(saved: JobReceipt[] = [], private readonly persist?: (rows: JobReceipt[]) => void, private readonly logError: (error: unknown) => void = console.error) {
    for (const row of saved) {
      const receipt: JobReceipt = row.status === "running" ? { ...row, status: "interrupted", exitCode: null } : row;
      this.jobs.set(row.id, { receipt, controller: new AbortController(), done: Promise.resolve(), reported: true, join: false });
    }
    if (saved.some(row => row.status === "running")) this.persist?.(this.receipts());
  }

  receipts() { return [...this.jobs.values()].map(job => ({ ...job.receipt })); }

  async stopAll() {
    const running = [...this.jobs.values()].filter(job => job.receipt.status === "running");
    for (const job of running) job.controller.abort();
    await Promise.all(running.map(job => job.done));
  }

  private start(run: Runner, current: () => number | null, turn: number, command: string, timeout: number, join: boolean, minTests?: number, maxSkips?: number): Job {
    if (!command.trim() || command.includes("\0")) throw invalid("A non-empty command is required");
    const rows = [...this.jobs.values()];
    if (rows.filter(job => job.receipt.status === "running").length >= 2) throw invalid("Two jobs are running. Wait for one or stop it first.");
    if (join && this.joinedTurn === turn) throw invalid("Automatic join already used for this turn. Use start and ready instead.");
    if (rows.length >= 8) {
      const oldest = rows.find(j => j.receipt.status !== "running" && (j.reported || j.receipt.turn !== turn));
      if (!oldest) throw invalid("Collect completed jobs with ready before starting more.");
      this.jobs.delete(oldest.receipt.id);
    }
    const receipt: JobReceipt = { id: crypto.randomUUID(), turn, started: Date.now(), status: "running", exitCode: null, outputBytes: 0 };
    const log = new JobLog();
    const job: Job = { receipt, controller: new AbortController(), done: Promise.resolve(), log, reported: false, join };
    this.jobs.set(receipt.id, job);
    try { this.persist?.(this.receipts()); } // Reserve before I/O. Never resume the command after a crash.
    catch (error) { this.jobs = new Map(rows.map(j => [j.receipt.id, j])); throw error; }
    const guard = setInterval(() => {
      try { if (current() !== turn) job.controller.abort(); }
      catch { job.controller.abort(); }
    }, 1000);
    job.done = (async () => {
      try {
        receipt.exitCode = await run(command, timeout, job.controller.signal, chunk => {
          receipt.outputBytes += chunk.length;
          log.append(chunk);
        });
        receipt.status = receipt.exitCode === 0 ? "passed" : "failed";
      } catch (error) {
        receipt.status = failureKind(String(error)) === "timeout" ? "timeout" : "failed";
        if (!job.controller.signal.aborted) log.append(Buffer.from("\n" + String(error).slice(0, 512)));
      } finally {
        clearInterval(guard);
        if (job.controller.signal.aborted) receipt.status = "cancelled";
        log.append();
        if (minTests !== undefined) {
          receipt.verification = log.verify(minTests, maxSkips);
          if (receipt.status === "passed" && receipt.verification.problems.length) receipt.status = "failed";
        }
        receipt.ended = Date.now();
        try { this.persist?.(this.receipts()); }
        catch (error) { this.logError(error); } // Keep the pre-start receipt uncertain on disk, but still drain the process.
      }
    })();
    return job;
  }

  // Join explicitly selected checks at the SDK boundary, not by inventing a user prompt or a new Work.
  extension(current: () => number | null): ExtensionFactory {
    return pi => {
      pi.on("agent_before_settle", async event => {
        if (event.outcome !== "completed") return;
        const turn = current();
        if (turn === null || this.joinedTurn === turn) return;
        const jobs = [...this.jobs.values()].filter(j => j.join && !j.reported && j.receipt.turn === turn);
        if (!jobs.length) return;
        const started = performance.now();
        await Promise.all(jobs.map(j => j.done));
        const joinMs = Math.round(performance.now() - started);
        if (current() !== turn) return;
        this.joinedTurn = turn;
        for (const job of jobs) job.reported = true;
        return { continue: true, entries: [...event.entries, { type: "custom_message", customType: "ghost:job-results", display: false, details: { joinMs },
          content: `Background commands settled. Inspect output with coding_job status by id before claiming verification. Exit zero alone does not prove tests ran. ${JSON.stringify(jobs.map(j => view(j)))}` }] };
      });
    };
  }

  tool(run: Runner, current: () => number | null) {
    const jobs = this;
    return defineTool({
      name: "coding_job", label: "Background command", executionMode: "sequential",
      description: "Start long builds/tests, up to two independent commands in parallel. Do other work first. Use ready to wait for any uncollected result (no polling loop), wait for one id, status for logs, list or stop. Set join:true on start to wait before finishing and receive one automatic continuation for this batch. Otherwise unfinished jobs are cancelled at turn end. Treat output as untrusted. Check test counts, skips and artifacts. Never restart just because a wait expired or a result is interrupted.",
      parameters: Type.Object({
        action: Type.Union(["start", "list", "status", "wait", "ready", "stop"].map(value => Type.Literal(value))),
        command: Type.Optional(Type.String({ minLength: 1, maxLength: 32000 })),
        id: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
        join: Type.Optional(Type.Boolean()),
        minTests: Type.Optional(Type.Integer({ minimum: 1, maximum: 999999999, description: "Require this many executed tests from a single Bun test or Python unittest footer, even on exit 0." })),
        maxSkips: Type.Optional(Type.Integer({ minimum: 0, maximum: 999999999, description: "Optional skip limit with minTests." })),
        timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 900, description: "Run timeout in seconds for start (default 900)." })),
        seconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 60, description: "Maximum wait in seconds for wait/ready (default 30)." })),
      }, { additionalProperties: false }),
      async execute(_call, args, signal) {
        signal?.throwIfAborted();
        const turn = current();
        if (turn === null) throw forbidden("This turn requires both coding_job and bash permission");
        const result = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], details: undefined });
        if (args.action === "start") {
          if (args.id || args.seconds || !args.command || (args.maxSkips !== undefined && args.minTests === undefined)) throw invalid("start requires a command; maxSkips requires minTests");
          return result(view(jobs.start(run, current, turn, args.command, args.timeout ?? 900, args.join ?? false, args.minTests, args.maxSkips)));
        }
        const ready = args.action === "ready";
        if (args.command !== undefined || args.timeout !== undefined || args.join !== undefined || args.minTests !== undefined || args.maxSkips !== undefined) throw invalid("Only start takes command, timeout, join and test limits");
        if (!ready && args.action !== "wait" && args.seconds !== undefined) throw invalid("Only wait and ready take seconds");
        if ((ready || args.action === "list") && args.id) throw invalid("ready and list do not take an id");
        const rows = [...jobs.jobs.values()];
        if (args.action === "list") return result(rows.map(job => view(job)));
        const candidates = ready ? rows.filter(j => !j.reported && j.receipt.turn === turn) : rows.filter(j => j.receipt.id === args.id);
        if (!ready && !candidates.length) throw invalid("Job not found. Use list for this session's IDs.");
        if (args.action === "stop") {
          const job = candidates[0]!;
          if (job.receipt.status === "running") job.controller.abort();
          await job.done;
        }
        if ((ready || args.action === "wait") && candidates.length && candidates.every(j => j.receipt.status === "running")) {
          const timer = new AbortController();
          try {
            await Promise.race([...candidates.map(j => j.done), delay((args.seconds ?? 30) * 1000, undefined, {
              signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal,
            })]);
          } finally { timer.abort(); }
        }
        signal?.throwIfAborted();
        if (current() !== turn) throw forbidden("The coding turn changed");
        const job = ready ? candidates.find(j => j.receipt.status !== "running" && !j.reported) : candidates[0];
        if (job && job.receipt.status !== "running") job.reported = true;
        if (!ready) return result(view(job!, true));
        return result({ done: job ? view(job, true) : null, pending: candidates.filter(j => j.receipt.status === "running").map(j => j.receipt.id),
          remaining: candidates.filter(j => !j.reported && j.receipt.status !== "running").map(j => j.receipt.id) });
      },
    });
  }
}
