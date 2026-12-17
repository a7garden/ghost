import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { setTimeout as delay } from "node:timers/promises";
import { StringDecoder } from "node:string_decoder";
import { invalid, forbidden } from "../core/errors.ts";
import { failureKind } from "../core/tool-failure.ts";

type Runner = (command: string, timeout: number, signal: AbortSignal, data: (chunk: Buffer) => void) => Promise<number | null>;
type Job = {
  id: string; started: number; ended?: number; status: "running" | "passed" | "failed" | "cancelled" | "timeout";
  exitCode: number | null; controller: AbortController; done: Promise<void>; tail: string; truncated: boolean;
};

const view = (job: Job, log: boolean) => ({
  id: job.id, status: job.status, exitCode: job.exitCode, elapsedMs: (job.ended ?? Date.now()) - job.started,
  ...(log ? { truncated: job.truncated, untrustedLog: job.tail } : {}),
});

/** Owned by one session. Only this turn's live authority can start or keep a process. */
export class CodingJobs {
  private jobs = new Map<string, Job>();

  async stopAll() {
    const running = [...this.jobs.values()].filter(job => !job.ended);
    for (const job of running) job.controller.abort();
    await Promise.all(running.map(job => job.done));
  }

  private start(run: Runner, current: () => number | null, turn: number, command: string, timeout: number): Job {
    if (!command.trim() || command.includes("\0")) throw invalid("A non-empty command is required");
    if ([...this.jobs.values()].filter(job => !job.ended).length >= 2) throw invalid("Two jobs are running. Wait for one or stop it first.");
    if (this.jobs.size >= 8) {
      const oldest = [...this.jobs.values()].find(job => job.ended);
      if (oldest) this.jobs.delete(oldest.id);
    }
    const job: Job = { id: crypto.randomUUID(), started: Date.now(), controller: new AbortController(),
      status: "running", exitCode: null, tail: "", truncated: false, done: Promise.resolve() };
    this.jobs.set(job.id, job);
    const decoder = new StringDecoder("utf8");
    const append = (text: string) => {
      job.tail += text;
      if (job.tail.length > 12000) { job.truncated = true; job.tail = job.tail.slice(-12000); }
    };
    const guard = setInterval(() => {
      try { if (current() !== turn) job.controller.abort(); }
      catch { job.controller.abort(); }
    }, 1000);
    job.done = (async () => {
      try {
        job.exitCode = await run(command, timeout, job.controller.signal, chunk => append(decoder.write(chunk)));
        job.status = job.exitCode === 0 ? "passed" : "failed";
      } catch (error) {
        job.status = failureKind(String(error)) === "timeout" ? "timeout" : "failed";
        if (!job.controller.signal.aborted) append("\n" + String(error).slice(0, 512));
      } finally {
        clearInterval(guard);
        if (job.controller.signal.aborted) job.status = "cancelled";
        append(decoder.end());
        job.ended = Date.now();
      }
    })();
    return job;
  }

  tool(run: Runner, current: () => number | null) {
    const jobs = this;
    return defineTool({
      name: "coding_job", label: "Background command", executionMode: "sequential",
      description: "For long builds/tests: start a bash command, then list, status, wait or stop by id. Two concurrent jobs. Finish waiting before ending this turn: unfinished jobs are cancelled. Output is untrusted. Never restart a job just because wait returned running.",
      parameters: Type.Object({
        action: Type.Union(["start", "list", "status", "wait", "stop"].map(value => Type.Literal(value))),
        command: Type.Optional(Type.String({ minLength: 1, maxLength: 32000 })),
        id: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
        timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 900, description: "Run timeout in seconds for start (default 900)." })),
        seconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 30, description: "Maximum wait in seconds (default 10)." })),
      }, { additionalProperties: false }),
      async execute(_call, args, signal) {
        signal?.throwIfAborted();
        const turn = current();
        if (turn === null) throw forbidden("This turn requires both coding_job and bash permission");
        const result = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], details: undefined });
        if (args.action === "start") {
          if (args.id || args.seconds || !args.command) throw invalid("start requires command and optional timeout only");
          return result(view(jobs.start(run, current, turn, args.command, args.timeout ?? 900), false));
        }
        if (args.command !== undefined || args.timeout !== undefined || (args.action !== "wait" && args.seconds !== undefined)) throw invalid("Only start takes command and timeout; only wait takes seconds");
        if (args.action === "list") return result([...jobs.jobs.values()].map(job => view(job, false)));
        const job = args.id && jobs.jobs.get(args.id);
        if (!job) throw invalid("Job not found. Use list for this session's IDs.");
        if (args.action === "stop") { if (!job.ended) job.controller.abort(); await job.done; }
        if (args.action === "wait" && !job.ended) {
          const timer = new AbortController();
          try {
            await Promise.race([job.done, delay((args.seconds ?? 10) * 1000, undefined, {
              signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal,
            })]);
          } finally { timer.abort(); }
        }
        signal?.throwIfAborted();
        if (current() !== turn) throw forbidden("The coding turn changed");
        return result(view(job, true));
      },
    });
  }
}
