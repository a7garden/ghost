import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { ExecutionTarget, Work } from "@ghost/contract";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ExecutionError, FileError, err } from "@earendil-works/pi-durable/env";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { Config } from "../config.ts";
import { sha256 } from "../core/ids.ts";
import type { ArtifactStore } from "../core/ports.ts";
import type { SandboxEnvFactory } from "../integrations/ports.ts";
import { createEgressProxy, type EgressProxy } from "../integrations/egress-proxy.ts";
import { buildSeatbeltPolicy, realBelow } from "./seatbelt.ts";
import { confineDirChain, readFileNoFollow, WorkspaceEnv, writeFileNoFollow } from "./workspace-env.ts";
import { HostExecutionEnv, HostMutationQueue, validateExecutionTarget } from "./host-env.ts";
import { ensureWorktree, repositoryOf, verifiedWorktree, worktreeBranch } from "./worktree.ts";

export { validateExecutionTarget } from "./host-env.ts";

/** App-owned sandbox lifetime; conversation consumers only need SandboxEnvFactory. */
export interface SandboxService extends SandboxEnvFactory {
  close(): Promise<void>;
}

/** A single path component: no separators, no dot segments, no empty name. */
function safeComponent(value: string, what: string): string {
  if (value.length === 0 || value === "." || value === ".." || /[/\\\0]/.test(value))
    throw new Error(`sandbox: unsafe ${what}: ${JSON.stringify(value.slice(0, 64))}`);
  return value;
}

/** One staging directory per Work. Only an explicit host target grants direct Mac execution. */
export function createSandbox(config: Config, artifacts: ArtifactStore): SandboxService {
  let closed = false;
  const hostMutations = new HostMutationQueue();
  /** One confined environment per review conversation, freed with the reviewed Work. */
  const reviewEnvs = new Map<string, HostExecutionEnv>();
  const worktreeMutations = new Map<string, HostMutationQueue>();
  const hostEnvs = new Map<HostExecutionEnv, Work>();
  const closingHostEnvs = new Map<HostExecutionEnv, Promise<void>>();
  const closeHostEnvs = async (matches: (work: Work) => boolean): Promise<void> => {
    await Promise.all([...hostEnvs].filter(([, work]) => matches(work)).map(([env]) => {
      let closing = closingHostEnvs.get(env);
      if (!closing) {
        closing = env.cleanup(BACKGROUND_CONTEXT).then(() => {
          hostEnvs.delete(env);
        }).finally(() => closingHostEnvs.delete(env));
        closingHostEnvs.set(env, closing);
      }
      return closing;
    }));
  };

  const workspacePath = (work: Work): string => {
    const path = join(
      config.root,
      "sandboxes",
      safeComponent(work.ghostId, "ghost id"),
      safeComponent(work.id, "work id"),
      "workspace",
    );
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  };

  const filesOnly = (work: Work, workspace: string, reason: string) => new WorkspaceEnv({
    hostRoot: workspace,
    id: `ghost-ws:${work.ghostId}/${work.id}`,
    exec: async () => err(new ExecutionError("shell_unavailable", reason)),
  });

  const envFor = async (work: Work, authorize?: () => string): Promise<ExecutionEnv> => {
    if (closed) throw new Error("sandbox: execution environments are closed");
    if (work.execution !== undefined) validateExecutionTarget(work.execution);
    const workspace = workspacePath(work);
    if (work.execution?.kind === "workspace") return await workspaceEnvFor(work, workspace);
    if (work.execution?.kind === "host") {
      // A worktree Work edits only its own checkout, so it waits on its own queue instead of every PC Work's.
      const cwd = work.execution.worktree ? ensureWorktree(config.root, work, work.execution.cwd) : work.execution.cwd;
      let mutations = hostMutations;
      if (work.execution.worktree) {
        mutations = worktreeMutations.get(cwd) ?? new HostMutationQueue();
        worktreeMutations.set(cwd, mutations);
      }
      const env = new HostExecutionEnv({
        cwd,
        workspace,
        id: "ghost-host",
        mutations,
        deadlineAt: work.deadlineAt,
        authorize,
      });
      hostEnvs.set(env, work);
      return env;
    }
    // Older records may have depended on isolation that no longer exists.
    return filesOnly(work, workspace, "Choose an execution environment for a new Work");
  };

  /** The single egress proxy every confined command shares; loopback only, closed with the service. */
  let egress: Promise<EgressProxy> | null = null;
  const egressPort = async (): Promise<number> => {
    egress ??= createEgressProxy();
    return Number(new URL((await egress).url).port);
  };

  /** Owner-configured readable project folders (`config.mac.roots` today; scopes supply more later). */
  const readRoots = (): string[] => {
    const roots: string[] = [];
    for (const root of config.mac?.roots ?? []) {
      const real = realBelow(root);
      if (real !== null) roots.push(real);
    }
    return roots;
  };

  const queueFor = (key: string): HostMutationQueue => {
    let mutations = worktreeMutations.get(key) ?? new HostMutationQueue();
    worktreeMutations.set(key, mutations);
    return mutations;
  };

  /**
   * The Work's own directory tree under the configured read roots: its worktree on branch
   * `ghost/<work>` when the cwd is a git repository (the owner's checkout is never edited), or
   * the directory itself, read-only, when it is not. Plus the git plumbing a commit touches.
   */
  const worktreeTarget = (work: Work, cwd: string): {
    cwd: string;
    writeRoots: string[];
    readRoots: string[];
    git: { objects: string; refs: string[]; admin: string } | null;
  } => {
    if (work.execution?.kind === "workspace" && work.execution.worktree === false)
      return { cwd, writeRoots: [], readRoots: [cwd], git: null };
    const { path: repo, admin, common } = verifiedWorktree(config.root, work, cwd);
    return {
      cwd: repo,
      // The admin directory is not a write root: only the files git itself rewrites are
      // writable, and each one is granted by name through the policy's git.admin boundary.
      writeRoots: [repo],
      readRoots: [common],
      git: {
        objects: join(common, "objects"),
        refs: [join(common, "refs/heads", worktreeBranch(work.id))],
        admin,
      },
    };
  };

  /**
   * The workspace execution kind: the Mac toolchain inside a Seatbelt boundary generated for this
   * one Work. Writes never leave its own directories; reads cover the toolchain and the configured
   * read roots; the network only reaches the Host egress proxy. It needs no hostExecution grant:
   * the boundary is the confinement.
   */
  const workspaceEnvFor = async (work: Work, workspace: string): Promise<ExecutionEnv> => {
    if (process.platform !== "darwin")
      return filesOnly(work, workspace, "Workspace execution requires macOS");
    // Keep mutable Work directories lexical beneath the trusted state root.
    const realWorkspace = join(realpathSync(config.root), "sandboxes", work.ghostId, work.id, "workspace");
    const writeRoots = [realWorkspace];
    const roots = [...readRoots()];
    let git: { objects: string; refs: string[]; admin: string } | null = null;
    let cwd = realWorkspace;
    const target = work.execution;
    if (target?.kind === "workspace" && target.cwd !== undefined) {
      const real = realBelow(target.cwd);
      if (real === null || !statSync(real).isDirectory())
        throw new Error(`sandbox: workspace execution cwd is not a directory: ${target.cwd}`);
      const material = worktreeTarget(work, real);
      cwd = material.writeRoots.length > 0 ? material.cwd : realWorkspace;
      writeRoots.push(...material.writeRoots);
      roots.push(...material.readRoots, real);
      git = material.git;
    }
    const env = new HostExecutionEnv({
      cwd,
      workspace: realWorkspace,
      id: `ghost-workspace:${work.ghostId}/${work.id}`,
      mutations: queueFor(cwd),
      deadlineAt: work.deadlineAt,
      boundary: buildSeatbeltPolicy(homedir(), config.root, {
        writeRoots,
        readRoots: roots,
        git: git ?? undefined,
        proxyPort: await egressPort(),
      }),
    });
    hostEnvs.set(env, work);
    return env;
  };

  /**
   * A reviewer's confined environment: its own scratch directory (writable), read-only access to
   * the reviewed Work's workspace and, when it has one, its worktree, and no network. The reviewer
   * can run the deliverable instead of trusting the summary, and cannot alter what it reviews.
   */
  const reviewEnvFor = (work: Work, conversationId: string): ExecutionEnv => {
    if (process.platform !== "darwin") throw new Error("review execution requires macOS");
    const cached = reviewEnvs.get(conversationId);
    if (cached !== undefined) return cached;
    workspacePath(work);
    const realWorkspace = join(realpathSync(config.root), "sandboxes", work.ghostId, work.id, "workspace");
    const reviewDir = confineDirChain(dirname(realWorkspace), [`review-${sha256(conversationId).slice(0, 12)}`], true);
    const viewRoots = [realWorkspace];
    const worktree = join(config.root, "worktrees", work.ghostId, work.id);
    const roots = readRoots();
    const extra: Record<string, string> = { GHOST_REVIEWED_WORKSPACE: realWorkspace };
    if (existsSync(join(worktree, ".git"))) {
      const target = work.execution;
      if (!target || target.kind === "container" || target.cwd === undefined)
        throw new Error("sandbox: reviewed worktree has no recorded repository target");
      const { path: real, common } = verifiedWorktree(config.root, work, target.cwd);
      viewRoots.push(real);
      extra.GHOST_REVIEWED_WORKTREE = real;
      roots.push(common);
    }
    const env = new HostExecutionEnv({
      cwd: reviewDir,
      workspace: reviewDir,
      id: `ghost-review:${conversationId}`,
      mutations: queueFor(`review:${conversationId}`),
      deadlineAt: null,
      extraProcessEnv: extra,
      boundary: buildSeatbeltPolicy(homedir(), config.root, {
        writeRoots: [reviewDir],
        readRoots: roots,
        viewRoots,
        proxyPort: null,
      }),
    });
    reviewEnvs.set(conversationId, env);
    hostEnvs.set(env, work);
    return env;
  };

  /** Admission-time validation beyond the static shape: the workspace cwd must be owner-readable. */
  const validateExecution = (target: ExecutionTarget): void => {
    if (target.kind !== "workspace" || target.cwd === undefined) return;
    if (process.platform !== "darwin") throw new Error("Workspace execution requires macOS");
    if (!isAbsolute(target.cwd) || target.cwd.includes("\0")) throw new Error("Workspace execution cwd must be an absolute path");
    const real = realBelow(target.cwd);
    if (real === null || !statSync(real).isDirectory()) throw new Error(`Workspace execution cwd is not a directory: ${target.cwd}`);
    const roots = readRoots();
    if (!roots.some((root) => real === root || real.startsWith(`${root}/`)))
      throw new Error(`Workspace execution cwd must be inside a configured readable root (${roots.join(", ") || "none configured"}): ${target.cwd}`);
    if (target.worktree !== false) repositoryOf(real);
  };

  const stageInputs = async (
    work: Work,
    inputs: { childId: string; name: string; digest: string }[],
  ): Promise<void> => {
    if (inputs.length === 0) return;
    const workspace = realpathSync(workspacePath(work));
    for (const input of inputs) {
      const childId = safeComponent(input.childId, "child id");
      const name = safeComponent(input.name, "artifact name");
      const bytes = await artifacts.read(input.digest);
      if (sha256(bytes) !== input.digest)
        throw new Error(`sandbox: artifact ${input.digest} does not match its bytes; refusing to stage it`);
      // Every directory component is verified real below the workspace, one mkdir at a time, so a
      // symlink planted at `inputs` or `inputs/<childId>` is refused instead of written through.
      const dir = confineDirChain(workspace, ["inputs", childId], true);
      const target = join(dir, name);
      for (let attempt = 0; ; attempt += 1) {
        let existing: Uint8Array | null = null;
        try {
          existing = readFileNoFollow(target);
        } catch (error) {
          if (!(error instanceof FileError) || error.code !== "not_found") throw error;
        }
        if (existing !== null) {
          if (sha256(existing) === input.digest) break; // already staged with the same bytes
          throw new Error(`sandbox: inputs/${childId}/${name} already exists with different bytes`);
        }
        try {
          writeFileNoFollow(target, bytes, "write");
          break;
        } catch (error) {
          // Lost a race to a concurrent stage (EEXIST): re-read and decide. Anything else is fatal.
          if ((error as NodeJS.ErrnoException | null)?.code !== "EEXIST" || attempt > 0) throw error;
        }
      }
    }
  };

  const release = async (work: Work): Promise<void> => {
    await closeHostEnvs((live) => live.id === work.id);
  };

  /** Stop Host processes before draining core lanes that may be waiting for their I/O. */
  const close = async (): Promise<void> => {
    closed = true;
    await closeHostEnvs(() => true);
    if (egress !== null) await egress.then((proxy) => proxy.close()).catch(() => undefined);
  };

  return { envFor, workspacePath, stageInputs, release, close, reviewEnvFor, validateExecution };
}
