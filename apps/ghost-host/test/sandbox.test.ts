import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Work } from "@ghost/contract";
import type { Context } from "@earendil-works/chord/context";
import type { ExecutionEnv, ShellExecOptions } from "@earendil-works/pi-durable/env";
import type { Config } from "../src/config.ts";
import { sha256 } from "../src/core/ids.ts";
import { createSandbox } from "../src/sandbox/index.ts";
import { MemoryArtifacts } from "./support.ts";

const context: Context = { abortSignal: undefined, value: () => undefined, toString: () => "sandbox-test" } as unknown as Context;

function localConfig(root: string): Config {
  return {
    root,
    host: "127.0.0.1",
    port: 62062,
    publicOrigin: "http://127.0.0.1:62062",
    uiDir: null,
    voice: null,
    apns: null,
    skills: null,
    reach: null,
    browser: null,
  };
}

let seq = 0;
function makeWork(ghostId = "ghost-1"): Work {
  seq += 1;
  const id = `work-${seq}-${crypto.randomUUID()}`;
  return {
    id,
    parentId: null,
    rootId: id,
    ghostId,
    originConversationId: "conversation-1",
    conversationId: null,
    title: "sandbox test",
    brief: "prove the workspace is confined",
    acceptance: { criteria: "", checks: [], reviewer: null },
    state: "running",
    revision: 1,
    revisionsUsed: 0,
    deadlineAt: null,
    scopeId: null, attachments: [], slot: null, retry: null, budgetMinutes: 90,
    budgetUsedMs: 0,
    budgetSince: null,
    budgetExtended: false,
    hold: null,
    result: null,
    verdict: null,
    reason: null,
    createdAt: 0,
    startedAt: null,
    endedAt: null,
    updatedAt: 0,
  };
}

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "ghost-sandbox-"));
}

async function execCapture(
  env: ExecutionEnv,
  command: string | readonly string[],
  options?: ShellExecOptions,
): Promise<{ result: Awaited<ReturnType<ExecutionEnv["exec"]>>; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const result = await env.exec(
    command,
    {
      ...options,
      onOutput: (text, _context, info) => {
        if (info.stream === "stdout") stdout += text;
        else stderr += text;
      },
    },
    context,
  );
  return { result, stdout, stderr };
}

describe("local sandbox", () => {
  test("each Work gets its own workspace directory under sandboxes/<ghost>/<work>", () => {
    const root = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork("ghost-7");
    const workspace = sandbox.workspacePath(work);
    expect(workspace).toBe(join(root, "sandboxes", "ghost-7", work.id, "workspace"));
    expect(existsSync(workspace)).toBe(true);
    expect(statSync(workspace).mode & 0o777).toBe(0o700);
    // Created on demand, and stable across calls.
    expect(sandbox.workspacePath(work)).toBe(workspace);
  });

  test("writes and reads inside the workspace work", async () => {
    const root = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork();
    const env = await sandbox.envFor(work);
    const workspace = sandbox.workspacePath(work);

    expect((await env.writeFile("notes.txt", "hello", context)).ok).toBe(true);
    expect(readFileSync(join(workspace, "notes.txt"), "utf8")).toBe("hello");
    const read = await env.readTextFile("notes.txt", context);
    expect(read.ok && read.value).toBe("hello");
    // Absolute paths inside the workspace are allowed.
    expect((await env.writeFile(join(workspace, "inside.txt"), "in", context)).ok).toBe(true);
    expect((await env.exists(join(workspace, "inside.txt"), context)).ok).toBe(true);
  });

  test("paths that climb out of the workspace are refused", async () => {
    const root = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork();
    const env = await sandbox.envFor(work);
    const workspace = sandbox.workspacePath(work);

    const escape = await env.writeFile("../escaped.txt", "no", context);
    expect(escape.ok).toBe(false);
    expect(!escape.ok && escape.error.code).toBe("permission_denied");

    const absolute = await env.writeFile("/tmp/ghost-sandbox-escape.txt", "no", context);
    expect(absolute.ok).toBe(false);
    expect(!absolute.ok && absolute.error.code).toBe("permission_denied");

    const read = await env.readTextFile("../escaped.txt", context);
    expect(read.ok).toBe(false);

    expect(existsSync(join(root, "escaped.txt"))).toBe(false);
    expect(existsSync("/tmp/ghost-sandbox-escape.txt")).toBe(false);
    expect(existsSync(join(workspace, "escaped.txt"))).toBe(false);
  });

  test("a symlink pointing outside the workspace is refused", async () => {
    const root = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork();
    const env = await sandbox.envFor(work);
    const workspace = sandbox.workspacePath(work);

    const outside = join(root, "outside.txt");
    writeFileSync(outside, "secret");
    symlinkSync(outside, join(workspace, "door"));

    const read = await env.readTextFile("door", context);
    expect(read.ok).toBe(false);
    expect(!read.ok && read.error.code).toBe("permission_denied");

    const write = await env.writeFile("door/planted.txt", "no", context);
    expect(write.ok).toBe(false);
    expect(existsSync(join(root, "planted.txt"))).toBe(false);
  });

  test("a dangling symlink is refused instead of planted through", async () => {
    const root = tempRoot();
    const outside = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork();
    const env = await sandbox.envFor(work);
    const workspace = sandbox.workspacePath(work);

    // The target does not exist yet: a write must not create it at the outside destination.
    symlinkSync(join(outside, "planted.txt"), join(workspace, "door"));

    const write = await env.writeFile("door", "planted", context);
    expect(write.ok).toBe(false);
    expect(!write.ok && write.error.code).toBe("permission_denied");
    expect(existsSync(join(outside, "planted.txt"))).toBe(false);

    const read = await env.readTextFile("door", context);
    expect(read.ok).toBe(false);
    expect(!read.ok && read.error.code).toBe("permission_denied");

    // Same refusal when the symlink hides in the middle of the path, pointing inside the workspace.
    mkdirSync(join(workspace, "real"));
    symlinkSync(join(workspace, "real"), join(workspace, "alias"));
    const through = await env.writeFile("alias/through.txt", "no", context);
    expect(through.ok).toBe(false);
    expect(existsSync(join(workspace, "real", "through.txt"))).toBe(false);
  });

  test("a symlinked .ghost-tmp is refused", async () => {
    const root = tempRoot();
    const outside = tempRoot();
    const sandbox = createSandbox(localConfig(root), new MemoryArtifacts());
    const work = makeWork();
    const env = await sandbox.envFor(work);
    symlinkSync(outside, join(sandbox.workspacePath(work), ".ghost-tmp"));

    const dir = await env.createTempDir(undefined, context);
    expect(dir.ok).toBe(false);
    expect(!dir.ok && dir.error.code).toBe("permission_denied");

    const file = await env.createTempFile({ suffix: ".log" }, context);
    expect(file.ok).toBe(false);

    // Nothing was created through the link.
    expect(readdirSync(outside)).toEqual([]);
  });

  test("legacy files remain accessible without granting an unconfined shell", async () => {
    const sandbox = createSandbox(localConfig(tempRoot()), new MemoryArtifacts());
    const env = await sandbox.envFor(makeWork());
    expect((await execCapture(env, "pwd")).result.ok).toBe(false);
  });

  test("stageInputs copies verified bytes and refuses tampered ones", async () => {
    const root = tempRoot();
    const artifacts = new MemoryArtifacts();
    const sandbox = createSandbox(localConfig(root), artifacts);
    const work = makeWork();
    const workspace = sandbox.workspacePath(work);
    const childId = "child-1";

    const artifact = await artifacts.put(new TextEncoder().encode("answer"), "answer.txt", "text/plain");
    await sandbox.stageInputs(work, [{ childId, name: "answer.txt", digest: artifact.digest }]);
    expect(readFileSync(join(workspace, "inputs", childId, "answer.txt"), "utf8")).toBe("answer");

    // Staging the same bytes again is a no-op.
    await sandbox.stageInputs(work, [{ childId, name: "answer.txt", digest: artifact.digest }]);

    // Bytes that do not match the digest are refused.
    artifacts.bytes.set(artifact.digest, new TextEncoder().encode("tampered"));
    await expect(sandbox.stageInputs(work, [{ childId, name: "answer.txt", digest: artifact.digest }])).rejects.toThrow(
      /does not match its bytes/,
    );
    expect(readFileSync(join(workspace, "inputs", childId, "answer.txt"), "utf8")).toBe("answer");

    // A name with a path separator is refused.
    const other = await artifacts.put(new TextEncoder().encode("x"), "x.txt", "text/plain");
    artifacts.bytes.set(other.digest, new TextEncoder().encode("x"));
    await expect(sandbox.stageInputs(work, [{ childId, name: "../escape.txt", digest: other.digest }])).rejects.toThrow(
      /unsafe artifact name/,
    );
    expect(existsSync(join(workspace, "escape.txt"))).toBe(false);
  });

  test("an existing staged file with different bytes is an error", async () => {
    const root = tempRoot();
    const artifacts = new MemoryArtifacts();
    const sandbox = createSandbox(localConfig(root), artifacts);
    const work = makeWork();
    const workspace = sandbox.workspacePath(work);
    const childId = "child-2";

    const first = await artifacts.put(new TextEncoder().encode("one"), "result.txt", "text/plain");
    await sandbox.stageInputs(work, [{ childId, name: "result.txt", digest: first.digest }]);

    const second = await artifacts.put(new TextEncoder().encode("two"), "result.txt", "text/plain");
    await expect(sandbox.stageInputs(work, [{ childId, name: "result.txt", digest: second.digest }])).rejects.toThrow(
      /already exists with different bytes/,
    );
    expect(readFileSync(join(workspace, "inputs", childId, "result.txt"), "utf8")).toBe("one");
  });

  test("stageInputs refuses a symlinked inputs directory", async () => {
    const root = tempRoot();
    const outside = tempRoot();
    const artifacts = new MemoryArtifacts();
    const sandbox = createSandbox(localConfig(root), artifacts);
    const work = makeWork();
    const workspace = sandbox.workspacePath(work);
    const artifact = await artifacts.put(new TextEncoder().encode("answer"), "answer.txt", "text/plain");

    // `inputs` itself replaced by a symlink to a host directory.
    symlinkSync(outside, join(workspace, "inputs"));
    await expect(
      sandbox.stageInputs(work, [{ childId: "child-1", name: "answer.txt", digest: artifact.digest }]),
    ).rejects.toThrow(/symbolic link/i);
    expect(existsSync(join(outside, "answer.txt"))).toBe(false);

    // `inputs/<childId>` replaced by a symlink: the child's artifact must not land outside.
    rmSync(join(workspace, "inputs"));
    mkdirSync(join(workspace, "inputs"), { mode: 0o700 });
    symlinkSync(outside, join(workspace, "inputs", "child-2"));
    await expect(
      sandbox.stageInputs(work, [{ childId: "child-2", name: "answer.txt", digest: artifact.digest }]),
    ).rejects.toThrow(/symbolic link/i);
    expect(existsSync(join(outside, "answer.txt"))).toBe(false);
  });
});
