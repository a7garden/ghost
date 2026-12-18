import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingJobs } from "../src/coding/jobs.ts";
import { backgroundRunner } from "../src/coding/tools.ts";

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ghost-job-")));
  const state = join(dir, "state");
  const cwd = join(dir, "cwd");
  mkdirSync(state); mkdirSync(cwd);
  const jobs = new CodingJobs();
  let turn: number | null = 1;
  const runner = backgroundRunner(state, cwd, null, new Set(), true);
  const tool = jobs.tool(runner, () => turn);
  async function call(action: string, args: Record<string, unknown> = {}) {
    const result = await tool.execute(crypto.randomUUID(), { action, ...args }, undefined, undefined, {} as never);
    const part = result.content[0];
    if (part?.type !== "text") throw new Error("Missing job status");
    return JSON.parse(part.text);
  }
  return { state, cwd, call, revoke: () => { turn = null; }, next: () => { turn = 2; },
    async close() { await jobs.stopAll(); rmSync(dir, { recursive: true, force: true }); } };
}

test("coding jobs run concurrently, preserve split output, bound logs and return actual exit codes", async () => {
  const f = fixture();
  try {
    const slow = await f.call("start", { command: "sleep 15" });
    const other = await f.call("start", { command: "sleep .1; printf '%15000s끝' x; exit 7" });
    expect(slow.status).toBe("running");
    await expect(f.call("start", { command: "echo unexpected" })).rejects.toThrow("Two jobs");
    const finished = await f.call("wait", { id: other.id });
    expect(finished).toMatchObject({ status: "failed", exitCode: 7, truncated: true });
    expect(finished.untrustedLog.length).toBe(12000);
    expect(finished.untrustedLog.endsWith("끝")).toBe(true);
    expect(await f.call("stop", { id: slow.id })).toMatchObject({ status: "cancelled" });
    expect(await f.call("list")).toHaveLength(2);
    const quick = await f.call("start", { command: "echo ok" });
    expect(await f.call("wait", { id: quick.id })).toMatchObject({ status: "passed", exitCode: 0, untrustedLog: "ok\n" });
  } finally { await f.close(); }
});

test("ready returns the first completion once, preserves a middle error and does not wait for its sibling", async () => {
  const f = fixture();
  try {
    const slow = await f.call("start", { command: "sleep 30" });
    const failed = await f.call("start", { command: "printf 'error: broken check\\n%25000s' x; exit 9" });
    const report = await f.call("ready");
    expect(report).toMatchObject({ pending: [slow.id], remaining: [], done: {
      id: failed.id, status: "failed", exitCode: 9, truncated: true, untrustedSamples: ["error: broken check"],
    } });
    expect(report.done.outputBytes).toBeGreaterThan(25000);
    expect(report.done.untrustedLog).not.toContain("broken check");
    await f.call("stop", { id: slow.id });
    expect(await f.call("ready")).toEqual({ done: null, pending: [], remaining: [] });
    expect(await f.call("status", { id: failed.id })).toEqual(report.done);
  } finally { await f.close(); }
});

test("jobs reserve before launch; restored receipts contain no command, output or runnable process", async () => {
  const done = Promise.withResolvers<number>();
  let started = 0;
  const run = async (_command: string, _seconds: number, _signal: AbortSignal, data: (chunk: Buffer) => void) => {
    started++;
    data(Buffer.from("private-output"));
    return done.promise;
  };
  const start = (jobs: CodingJobs) => jobs.tool(run, () => 1).execute("a", { action: "start", command: "private-command" }, undefined, undefined, {} as never);
  await expect(start(new CodingJobs([], () => { throw Error("ledger failed"); }))).rejects.toThrow("ledger failed");
  expect(started).toBe(0);
  const jobs = new CodingJobs();
  await start(jobs);
  const snapshot = jobs.receipts();
  expect(JSON.stringify(snapshot)).not.toContain("private");
  const restored = new CodingJobs(snapshot);
  expect(restored.receipts()[0]).toMatchObject({ status: "interrupted", exitCode: null });
  expect(started).toBe(1);
  done.resolve(0);
  await jobs.stopAll();
  expect(restored.receipts()[0]?.status).toBe("interrupted");
});

test("test limits require an actual single footer; exit zero alone is not enough", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.cwd, "check.test.ts"), `import {test,expect} from "bun:test";
      test("one", () => expect(true).toBe(true));
      test.skip("not run", () => {});`);
    const check = async (command: string, minTests: number, maxSkips: number) => {
      const { id } = await f.call("start", { command, minTests, maxSkips });
      return f.call("wait", { id });
    };
    const bun = await check("bun test check.test.ts", 1, 1);
    expect(bun).toMatchObject({ status: "passed", exitCode: 0, verification: { ran: 2, executed: 1, skipped: 1, problems: [] } });
    expect(await check("printf 'Ran 0 tests in 0.000s\\n\\nOK\\n'", 1, 0)).toMatchObject({
      status: "failed", exitCode: 0, verification: { ran: 0, problems: ["insufficient_tests"] },
    });
    expect(await check("bun test check.test.ts", 2, 0)).toMatchObject({
      status: "failed", exitCode: 0, verification: { problems: ["insufficient_tests", "too_many_skips"] },
    });
    expect(await check("echo OK", 1, 0)).toMatchObject({ status: "failed", verification: { problems: ["unrecognized_summary"] } });
    expect(await check("bun test check.test.ts && bun test check.test.ts", 1, 1)).toMatchObject({
      status: "failed", verification: { problems: ["unrecognized_summary"] },
    });
  } finally { await f.close(); }
});

test("coding jobs enforce timeouts, current authority and session ownership", async () => {
  const f = fixture(), other = fixture();
  try {
    await expect(f.call("start", { command: "  " })).rejects.toThrow("command");
    const timed = await f.call("start", { command: "sleep 12", timeout: 1 });
    const revoked = await f.call("start", { command: "sleep 12" });
    await expect(other.call("status", { id: timed.id })).rejects.toThrow("not found");
    expect(await f.call("wait", { id: timed.id })).toMatchObject({ status: "timeout" });
    f.revoke();
    await expect(f.call("start", { command: "echo blocked" })).rejects.toThrow("permission");
    await Bun.sleep(1150);
    f.next();
    expect(await f.call("status", { id: revoked.id })).toMatchObject({ status: "cancelled" });
  } finally { await f.close(); await other.close(); }
});

test.skipIf(process.platform !== "darwin")("a background shell cannot read the Host state", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.state, "marker"), "private-value");
    const { id } = await f.call("start", { command: 'cat "' + f.state + '/marker"' });
    const result = await f.call("wait", { id });
    expect(result.status).toBe("failed");
    expect(result.untrustedLog).not.toContain("private-value");
  } finally { await f.close(); }
});
