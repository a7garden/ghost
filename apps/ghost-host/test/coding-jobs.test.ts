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
  return { state, call, revoke: () => { turn = null; }, next: () => { turn = 2; },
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
