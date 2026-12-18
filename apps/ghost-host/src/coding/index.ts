import { mkdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { createAgentSession, createCodemodeExtension, DefaultResourceLoader, SessionManager, SettingsManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, ImageContent } from "@earendil-works/pi-ai";
import { type CodingDialog, type CodingDialogAnswer, type CodingEvent, type CodingImage, type CodingItem, type CodingPrompt, type CodingSession, type CodingSessionCreate } from "@ghost/contract";
import type { PiPackageOverrides, PiSessionConfig, PiSettings, PiSettingsOverrides } from "@ghost/contract";
import { conflict, invalid, notFound } from "../core/errors.ts";
import { digestOf, newId } from "../core/ids.ts";
import type { CodingSessionRecord, Ledger } from "../ledger/ledger.ts";
import { PiConfig, sdkPiSettings } from "./config.ts";
import { installedSkillPath, PiExtensions, type PiResources } from "./extensions.ts";
import { Dialogs } from "./dialogs.ts";
import { CodingModels, type CodingModelSelection, type CodingModelSource } from "./models.ts";
import { ghostCodingSessionId, type CodingRequester, type CodingSessionsPort, type CodingSettled } from "./ports.ts";
import { CodingJobs } from "./jobs.ts";
import { codingStats, failureHint, statsNotice, storedEntries } from "./stats.ts";
import { backgroundRunner, codingBash, codingFileTools, toolExtension, PI_TOOLS } from "./tools.ts";
import { Transcript } from "./transcript.ts";
import { SESSION_TITLE_MAX, type SessionNamer } from "./title.ts";
import { codingUiTools, type CodingUi } from "./ui-tools.ts";
import { changesFor, CodingFiles, prepareWorkspace, readRegular, safePath, worktreeGit } from "./workspace.ts";

const busy = (session: CodingSession) => session.state === "working" || session.state === "waiting";
const PAGE_SIZE = 100;
const MAX_PENDING = 16;
type Prompt = { text: string; images: ImageContent[]; attachments: CodingImage[] };
type FollowUp = Prompt & { turn: number };
type Listener = (event: CodingEvent) => void;
type Settlement = Omit<CodingSettled, "session">;
type GhostRequester = Extract<CodingRequester, { kind: "ghost" }>;
const SANDBOX_TITLE = "빈 폴더";

/** The first line of an instruction as a short name, or null when there is no text to name it by. */
function promptTitle(text: string): string | null {
  const line = text.split("\n").map(part => part.replace(/^[\s#>*`\-]+/, "").replace(/\s+/g, " ").trim()).find(Boolean);
  if (!line) return null;
  const chars = Array.from(line);
  return chars.length > SESSION_TITLE_MAX ? `${chars.slice(0, SESSION_TITLE_MAX - 1).join("").trimEnd()}…` : line;
}

/** The names a session gets at create when the owner gives no title: the sandbox placeholder, or the folder it works in. */
function defaultTitles(session: Pick<CodingSession, "cwd" | "repo">): string[] {
  return [SANDBOX_TITLE, "샌드박스", (basename(session.repo ?? session.cwd) || session.cwd).slice(0, 200)];
}

interface CodingSessionOptions extends CodingModelSource {
  root: string;
  ledger: Ledger;
  log(message: string, detail?: unknown): void;
  authorizeGhost(requester: GhostRequester, id: string): void;
  allowGhostJob?(requester: GhostRequester, id: string, turn: number): boolean;
  ui?: CodingUi;
  /** Names a new session from its first instruction with the session's model. Without it the first line stays the name. */
  nameSession?: SessionNamer;
  /** Where an owner session with no folder works; one empty directory per session. Default `~/Ghost`. */
  sandboxRoot?: string;
}

interface SessionHandle {
  jobs: CodingJobs;
  record: CodingSessionRecord;
  directory: string;
  files: CodingFiles;
  listeners: Set<Listener>;
  serial: Promise<unknown>;
  followUps: FollowUp[];
  manager?: SessionManager;
  transcript?: Transcript;
  agent?: AgentSession;
  dialogs?: Dialogs;
  run?: Promise<void>;
  piResourcesKey?: string;
  piQueued?: number[];
  piSteeringImages: CodingImage[][];
  piFollowUpImages: CodingImage[][];
  compacting?: boolean;
  lastAssistant?: AssistantMessage;
  lastWaiting?: number;
  naming?: AbortController;
  aborting: boolean;
}

// Same first-readable precedence as Pi's loadContextFileFromDir, but only
// for regular files under this session's authorized root.
function projectContext(cwd: string) {
  for (const name of ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"]) {
    try {
      const path = safePath(cwd, name);
      return [{ path, content: readRegular(path, 128_000).toString("utf8").replace(/^\uFEFF/, "") }];
    } catch { /* missing or not an approved file */ }
  }
  return [];
}

export class CodingSessions implements CodingSessionsPort {
  readonly baseTools = PI_TOOLS;
  readonly models: CodingModels;
  readonly piConfig: PiConfig;
  readonly piExtensions: PiExtensions;
  private readonly root: string;
  private readonly directory: string;
  private readonly handles = new Map<string, SessionHandle>();
  private readonly creating = new Map<string, Promise<CodingSession>>();
  private readonly settled = new Set<(event: CodingSettled) => void>();
  private readonly hostPorts = new Set<number>();
  private stopping = false;

  constructor(private readonly options: CodingSessionOptions) {
    this.root = realpathSync(options.root);
    this.directory = join(this.root, "coding-sessions");
    this.models = new CodingModels(options);
    this.piConfig = new PiConfig(options.ledger, this.models);
    this.piExtensions = new PiExtensions(this.root, options.ledger);
    for (const record of options.ledger.codingSessions()) {
      this.piConfig.preserveLegacySession(record.session);
      // Sessions stored before ghostId existed carry it from their requester.
      if ((record.session as CodingSession & { ghostId?: string | null }).ghostId === undefined) {
        record.session = { ...record.session, ghostId: record.requester.kind === "ghost" ? record.requester.ghostId : null };
        this.options.ledger.putCodingSession(record);
      }
      if (busy(record.session)) {
        const at = Date.now();
        const turns = record.pending.length ? record.pending : [record.session.turn];
        record.session = { ...record.session, state: "failed", updatedAt: at, pendingDialog: null };
        record.interrupted.push(...turns.map(turn => ({ turn, at })));
        if (record.requester.kind === "ghost") record.reports.push(...turns.map(turn => ({ turn, outcome: "interrupted" as const, finalText: null })));
        record.active = null;
        record.pending = [];
        this.options.ledger.putCodingSession(record);
      }
      this.handles.set(record.session.id, this.makeHandle(record));
    }
  }

  protectHostPort(port: number): void {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid("invalid coding Host listener port");
    this.hostPorts.add(port);
  }

  list(): CodingSession[] {
    return Array.from(this.handles.values(), handle => handle.record.session).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  }

  get(id: string): CodingSession | null { return this.handles.get(id)?.record.session ?? null; }

  async create(input: CodingSessionCreate, requester: CodingRequester): Promise<CodingSession> {
    if (this.stopping) throw conflict("coding sessions are shutting down");
    if (input.repo && input.cwd || (!input.repo && input.branch)) throw invalid("provide at most one of repo or cwd; branch requires a repository");
    if (requester.kind === "ghost" && !input.repo && !input.cwd) throw invalid("Ghost coding requires a working directory");
    const id = requester.kind === "ghost" ? ghostCodingSessionId(requester) : `coding-${newId()}`;
    const prior = this.get(id);
    if (prior) return this.creating.get(id) ?? prior;
    const pending = this.creating.get(id);
    if (pending) return pending;
    const creation = this.createOne(id, input, requester);
    this.creating.set(id, creation);
    try { return await creation; }
    finally { this.creating.delete(id); }
  }

  private async createOne(id: string, input: CodingSessionCreate, requester: CodingRequester): Promise<CodingSession> {
    const settings = this.piConfig.defaults();
    const { model, thinking } = await this.piConfig.selection(input.model, input.thinking ?? (input.model ? undefined : settings.thinking), input.thinking !== undefined);
    if (this.stopping) throw conflict("coding sessions are shutting down");
    if (input.prompt !== undefined && !input.prompt.trim()) throw invalid("initial coding prompt needs text");
    const authorize = requester.kind === "ghost" ? () => this.options.authorizeGhost(requester, id) : undefined;
    authorize?.();
    const directory = join(this.directory, id);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // No folder: the owner works in an empty sandbox directory of its own, like a chat with no project.
    const sandbox = input.repo || input.cwd ? null : join(this.options.sandboxRoot ?? join(homedir(), "Ghost"), `sandbox-${id.replace(/-/g, "").slice(-12)}`);
    if (sandbox) mkdirSync(sandbox, { recursive: true, mode: 0o700 });
    const workspace = prepareWorkspace(this.root, sandbox ?? input.repo ?? input.cwd!, directory, id, !!input.repo, input.branch, requester.kind === "ghost");
    const at = Date.now();
    const session: CodingSession = {
      ...workspace, id, title: (input.title?.trim() || (sandbox ? SANDBOX_TITLE : basename(workspace.repo ?? workspace.cwd) || workspace.cwd)).slice(0, 200),
      model: { provider: model.provider, model: model.id }, thinking, workId: requester.kind === "ghost" ? requester.workId : null,
      ghostId: requester.kind === "ghost" ? requester.ghostId : null,
      state: "idle", turn: 0, pendingDialog: null, usage: { input: 0, output: 0, cost: 0 }, createdAt: at, updatedAt: at,
    };
    const record: CodingSessionRecord = { session, requester, ownerNamed: !!input.title?.trim(), active: null, pending: [], reports: [], interrupted: [] };
    this.options.ledger.putCodingSession(record);
    // The session keeps the model it started on; the owner's last choice only seeds the next agent.
    this.piConfig.saveOverrides(id, { model: session.model, thinking });
    if (requester.kind === "owner") this.piConfig.remember(session.model, thinking);
    const handle = this.makeHandle(record);
    this.handles.set(id, handle);
    if (input.prompt !== undefined) await this.admitPrompt(handle, { text: input.prompt }, authorize);
    return this.get(id)!;
  }

  async prompt(id: string, input: CodingPrompt): Promise<{ disposition: "started" | "queued" }> {
    const handle = this.require(id);
    return this.admitPrompt(handle, input);
  }

  private admitPrompt(handle: SessionHandle, input: CodingPrompt, authorize?: () => void): Promise<{ disposition: "started" | "queued" }> {
    return this.serial(handle, async () => {
      this.writable(handle);
      if (!input.text.trim() && !input.images?.length) throw invalid("coding prompt needs text or an image");
      if (handle.compacting) throw conflict("맥락 압축이 끝난 뒤 요청을 보낼 수 있습니다.");
      const working = busy(handle.record.session);
      if (handle.record.requester.kind === "owner" && input.text.trim() === "/stats") {
        if (working || input.images?.length) throw conflict("작업이 끝난 뒤 첨부 없이 /stats를 입력하세요.");
        const transcript = this.transcript(handle);
        transcript.display({ id: `stats:${newId()}`, kind: "notice", at: Date.now(), level: "info", text: statsNotice(this.stats(handle.record.session.id)) });
        return { disposition: "started" };
      }
      const mode = input.mode ?? "prompt";
      if (working && mode === "prompt") throw conflict("a coding turn is already working");
      if (working && mode === "steer" && (handle.record.session.state !== "working" || !handle.agent?.isStreaming || handle.record.active === null)) {
        throw conflict("the active coding turn cannot be steered now");
      }
      if (working && handle.record.pending.length + (handle.agent?.pendingMessageCount ?? 0) >= MAX_PENDING) throw conflict("coding prompt queue is full");
      const images: ImageContent[] = [];
      const attachments: CodingImage[] = [];
      for (const image of input.images ?? []) {
        const content: ImageContent = { type: "image", mimeType: image.mimeType, data: image.data };
        attachments.push(handle.files.attach(content, image.name));
        images.push(content);
      }
      const prompt = { text: input.text, images, attachments };
      if (working && mode === "steer") {
        const agent = handle.agent!;
        const turn = handle.record.active;
        const result = await agent.steer(prompt.text, images, { source: "rpc" });
        if (handle.record.active !== turn) {
          agent.clearQueue();
          this.transcript(handle).discardImages();
          throw conflict("the coding turn finished before steering was accepted");
        }
        if (result === "queued") handle.piSteeringImages.push(attachments);
        this.save(handle, {});
        return { disposition: "queued" };
      }
      const turn = handle.record.session.turn + 1;
      if (working) {
        if (handle.record.requester.kind === "owner" && handle.agent?.isStreaming && !handle.followUps.length) {
          const turnAtAdmission = handle.record.active;
          const result = await handle.agent.followUp(prompt.text, images, { source: "rpc" });
          if (handle.record.active !== turnAtAdmission) {
            handle.agent.clearQueue();
            throw conflict("the coding turn finished before the follow-up was accepted");
          }
          if (result === "queued") handle.piFollowUpImages.push(attachments);
          (handle.piQueued ??= []).push(turn);
          handle.record.pending.push(turn);
          this.save(handle, { turn });
          return { disposition: "queued" };
        }
        // Ghost follow-ups keep their own Host turns and durable Work reports.
        handle.followUps.push({ ...prompt, turn });
        handle.record.pending.push(turn);
        this.save(handle, { turn });
        return { disposition: "queued" };
      }
      const agent = await this.sessionAgent(handle);
      this.writable(handle);
      authorize?.();
      // A session still carrying a default name is named by its first instruction; an explicit title is kept.
      // The name rides on the start's own save, so no idle event slips out between admission and work.
      const named = !handle.record.ownerNamed && handle.record.session.turn === 0 && defaultTitles(handle.record.session).includes(handle.record.session.title) ? promptTitle(input.text) : null;
      if (named) handle.record.session = { ...handle.record.session, title: named };
      handle.record.pending.push(turn);
      this.start(handle, agent, { ...prompt, turn });
      if (named && handle.record.requester.kind === "owner" && this.options.nameSession) void this.nameFromModel(handle, named, prompt.text);
      return { disposition: "started" };
    });
  }

  async abort(id: string): Promise<void> {
    const handle = this.require(id);
    await this.serial(handle, () => this.stopHandle(handle, false));
  }

  async close(id: string): Promise<void> {
    const handle = this.require(id);
    await this.serial(handle, async () => {
      if (handle.record.session.state === "closed") return;
      await this.stopHandle(handle, false);
      handle.agent?.dispose();
      handle.agent = undefined;
      this.save(handle, { state: "closed", pendingDialog: null });
    });
  }

  async answer(id: string, dialogId: string, answer: CodingDialogAnswer): Promise<void> {
    const handle = this.require(id);
    this.writable(handle);
    if (!handle.dialogs) throw notFound("coding dialog is no longer open");
    handle.dialogs.answer(dialogId, answer);
  }

  async rename(id: string, patch: { title?: string; model?: CodingSession["model"]; thinking?: CodingSession["thinking"] }): Promise<CodingSession> {
    const handle = this.require(id);
    return this.serial(handle, async () => {
      this.writable(handle);
      const update: Partial<CodingSession> = {};
      if (patch.title !== undefined) {
        if (!patch.title.trim()) throw invalid("coding session title cannot be empty");
        update.title = patch.title.trim();
        handle.record.ownerNamed = true;
      }
      if (patch.model !== undefined || patch.thinking !== undefined) {
        const current = this.piConfig.overrides(id);
        const overrides = { ...current, ...patch };
        delete overrides.title;
        if (patch.model && !patch.thinking) delete overrides.thinking;
        return this.reconfigurePi(handle, overrides, update);
      }
      return this.save(handle, update);
    });
  }

  private resources(handle: SessionHandle) {
    const id = handle.record.session.id;
    const settings = this.piConfig.effective(handle.record.session);
    const external = handle.record.requester.kind === "owner" ? this.piExtensions.resources(id) : undefined;
    const uiNames = this.uiCatalog(handle);
    const context = projectContext(handle.files.cwd);
    const key = JSON.stringify([digestOf(context), settings.toolAllowlist, uiNames, external?.additionalExtensionPaths, external?.additionalSkillPaths, external?.additionalPromptTemplatePaths]);
    return { settings, external, uiNames, context, key };
  }

  // Match Pi RPC get_commands. A read must not start a session or run package code.
  piCommands(id?: string): string[] {
    const handle = id ? this.require(id) : undefined;
    if (handle && handle.record.requester.kind !== "owner") return [];
    if (handle?.agent && handle.piResourcesKey === this.resources(handle).key) {
      const agent = handle.agent;
      return [...new Set([
        "stats",
        ...agent.extensionRunner.getRegisteredCommands().map(command => command.invocationName),
        ...agent.promptTemplates.map(template => template.name),
        ...agent.resourceLoader.getSkills().skills.map(skill => "skill:" + skill.name),
      ])];
    }
    const commands = this.piExtensions.commands(id);
    return handle ? [...new Set(["stats", ...commands])] : commands;
  }

  piSession(id: string): PiSessionConfig {
    const handle = this.require(id);
    const packages = this.piExtensions.list();
    const resourcesAllowed = handle.record.requester.kind === "owner";
    return {
      defaults: this.piConfig.defaults(handle.record.session.model), overrides: this.piConfig.overrides(id), packages,
      packageOverrides: this.piExtensions.overrides(id),
      context: handle.agent?.getContextUsage() ?? this.piConfig.context(id),
      imageResizeAvailable: this.piConfig.imageResizeAvailable,
      resourcesAllowed,
      tools: [...new Set([...PI_TOOLS, ...this.uiCatalog(handle), ...(resourcesAllowed ? packages.flatMap(item => item.tools) : [])])],
    };
  }

  async savePiSettings(settings: PiSettings): Promise<PiSettings> {
    const saved = await this.piConfig.saveDefaults(settings);
    await Promise.all([...this.handles.values()].map(handle => this.serial(handle, async () => {
      if (handle.record.session.state === "closed") return;
      if (handle.agent) this.applyPiSettings(handle.agent, this.piConfig.effective(handle.record.session));
    })));
    return saved;
  }

  async setPiSession(id: string, overrides: PiSettingsOverrides): Promise<PiSessionConfig> {
    const handle = this.require(id);
    await this.serial(handle, () => this.reconfigurePi(handle, overrides));
    return this.piSession(id);
  }

  async setPiSessionPackage(id: string, packageId: string, overrides: PiPackageOverrides) {
    const handle = this.require(id);
    return this.serial(handle, async () => {
      this.writable(handle);
      // Ghost can create and prompt its own Pi sessions. It may not use that path
      // to select owner-installed code running with full Host privileges.
      if (handle.record.requester.kind !== "owner") throw conflict("소유자가 연 세션에서만 Pi 리소스를 사용할 수 있습니다.");
      return this.piExtensions.setOverrides(id, packageId, overrides);
    });
  }

  async compactPiSession(id: string) {
    const handle = this.require(id);
    const compacting = await this.serial(handle, async () => {
      this.writable(handle);
      if (busy(handle.record.session) || handle.compacting) throw conflict("작업이 끝난 뒤 압축할 수 있습니다.");
      if (!this.transcript(handle).page(undefined, 1).length) throw conflict("압축할 기록이 없습니다.");
      const agent = await this.sessionAgent(handle);
      handle.compacting = true;
      const run = agent.compact().catch(error => {
        throw invalid(error instanceof Error ? error.message : String(error));
      }).finally(() => { handle.compacting = false; handle.run = undefined; });
      // Release the serial gate while Pi summarizes so abort/shutdown can cancel it.
      handle.run = run.then(() => {}, () => {});
      return { run };
    });
    await compacting.run;
    return this.piSession(id);
  }

  private piSelection(handle: SessionHandle, overrides = this.piConfig.overrides(handle.record.session.id)) {
    // A session follows its own model; an override that names none leaves it where it is.
    const { model, thinking } = handle.record.session;
    return this.piConfig.selection(overrides.model ?? model, overrides.thinking ?? thinking, overrides.thinking != null);
  }

  private async reconfigurePi(handle: SessionHandle, overrides: PiSettingsOverrides, update?: Partial<CodingSession>): Promise<CodingSession> {
    this.writable(handle);
    this.piConfig.assertImageResize(overrides.imageAutoResize);
    const before = this.piConfig.overrides(handle.record.session.id);
    if (before.model?.provider !== overrides.model?.provider || before.model?.model !== overrides.model?.model ||
      (before.model === null) !== (overrides.model === null) || before.thinking !== overrides.thinking) {
      const selected = await this.piSelection(handle, overrides);
      const { model: from, thinking: level } = handle.record.session;
      const changed = selected.model.provider !== from.provider || selected.model.id !== from.model || selected.thinking !== level;
      await this.applyPiModel(handle, selected);
      const model = { provider: selected.model.provider, model: selected.model.id };
      if (changed && handle.record.requester.kind === "owner") this.piConfig.remember(model, selected.thinking);
      overrides = { ...overrides, model, thinking: selected.thinking };
    }
    this.piConfig.saveOverrides(handle.record.session.id, overrides);
    if (handle.agent) this.applyPiSettings(handle.agent, this.piConfig.effective(handle.record.session));
    return update?.title ? this.save(handle, update) : handle.record.session;
  }

  private async applyPiModel(handle: SessionHandle, selected: CodingModelSelection): Promise<void> {
    const current = handle.record.session;
    const model = { provider: selected.model.provider, model: selected.model.id };
    if (handle.agent) {
      if (handle.agent.model?.id !== model.model || handle.agent.model?.provider !== model.provider) await handle.agent.setModel(selected.model);
      handle.agent.setThinkingLevel(selected.thinking);
    }
    if (current.model.provider !== model.provider || current.model.model !== model.model || current.thinking !== selected.thinking) {
      this.save(handle, { model, thinking: selected.thinking });
    }
  }

  private applyPiSettings(agent: AgentSession, config: PiSettings): void {
    agent.settingsManager.applyOverrides(sdkPiSettings(config));
    if (agent.steeringMode !== config.steeringMode) agent.setSteeringMode(config.steeringMode);
    if (agent.followUpMode !== config.followUpMode) agent.setFollowUpMode(config.followUpMode);
  }

  stats(id: string) {
    const handle = this.require(id);
    const entries = handle.manager?.getEntries() ?? storedEntries(join(handle.directory, "session.jsonl"));
    return { ...codingStats(entries), jobs: handle.jobs.receipts() };
  }

  items(id: string, options?: { after?: string; limit?: number }): CodingItem[] {
    const limit = Math.max(1, Math.min(PAGE_SIZE, options?.limit ?? PAGE_SIZE));
    return this.transcript(this.require(id)).page(options?.after, limit);
  }

  subscribe(id: string, listener: Listener): () => void {
    const handle = this.require(id);
    handle.listeners.add(listener);
    return () => handle.listeners.delete(listener);
  }

  onSettled(listener: (event: CodingSettled) => void): () => void {
    this.settled.add(listener);
    // Re-submit durable evidence on attach. The Work bridge uses a deterministic delivery ID and
    // can reconcile a crash between this transaction and the report's submission to Ghost Pi.
    for (const handle of this.handles.values()) {
      for (const report of handle.record.reports) this.invoke(listener, { session: handle.record.session, ...report });
    }
    return () => this.settled.delete(listener);
  }

  changes(id: string) { return changesFor(this.require(id).record.session); }
  busy(): boolean { return this.creating.size > 0 || Array.from(this.handles.values()).some(handle => handle.compacting || busy(handle.record.session)); }
  file(id: string, path: string) { return this.require(id).files.get(path); }

  async shutdown(): Promise<void> {
    this.stopping = true;
    await Promise.allSettled(this.creating.values());
    await Promise.all(Array.from(this.handles.values(), handle => this.serial(handle, async () => {
      // Preserve the last open turn reservation. Startup publishes interrupted without replay.
      await this.stopHandle(handle, true);
      handle.agent?.dispose();
      handle.agent = undefined;
    })));
    await this.models.shutdown();
  }

  private async stopHandle(handle: SessionHandle, shuttingDown: boolean): Promise<void> {
    handle.naming?.abort();
    if (handle.compacting) {
      await handle.agent?.abort();
      await handle.run;
      return;
    }
    if (!busy(handle.record.session)) return;
    handle.aborting = true;
    handle.followUps.length = 0;
    handle.transcript?.discardImages();
    handle.agent?.clearQueue();
    const stopping = handle.agent?.abort();
    await handle.jobs.stopAll();
    handle.dialogs?.cancel();
    await stopping;
    await handle.run;
    if (!shuttingDown) {
      const pending = handle.record.pending.slice();
      handle.record.active = null;
      for (const turn of pending) this.settle(handle, { turn, outcome: "aborted", finalText: null });
      this.save(handle, { state: "idle", pendingDialog: null });
    }
    handle.aborting = false;
  }

  private start(handle: SessionHandle, agent: AgentSession, input: FollowUp): void {
    handle.record.active = input.turn;
    handle.lastAssistant = undefined;
    this.transcript(handle).queueImages(input.attachments);
    this.save(handle, { turn: Math.max(input.turn, handle.record.session.turn), state: "working", pendingDialog: null });
    const run = agent.prompt(input.text, { images: input.images, source: "rpc", expandPromptTemplates: handle.record.requester.kind === "owner" });
    handle.run = run.then(() => agent.waitForIdle()).finally(() => handle.jobs.stopAll()).then(
      () => this.finish(handle, input.turn),
      error => this.finish(handle, input.turn, error),
    ).catch(error => this.options.log("coding session settlement failed", error));
  }

  private finish(handle: SessionHandle, turn: number, error?: unknown): void {
    if (handle.record.active !== turn) return;
    handle.run = undefined;
    if (this.stopping) return;
    handle.record.active = null;
    const last = handle.lastAssistant;
    const aborted = handle.aborting || last?.stopReason === "aborted";
    const failure = error ?? (last?.stopReason === "error" || last?.stopReason === "length" ? last.errorMessage || `Model stopped (${last.stopReason})` : undefined);
    const outcome = aborted ? "aborted" : failure ? "failed" : "done";
    const finalText = last?.content.filter(part => part.type === "text").map(part => part.text).join("\n").slice(0, 12_000) || null;
    handle.transcript?.discardImages();
    handle.dialogs?.cancel();
    if (outcome === "failed") this.transcript(handle).display({ id: `failed:${turn}`, kind: "notice", at: Date.now(), level: "error", text: String(failure).slice(0, 4000) });
    this.piConfig.saveContext(handle.record.session.id, handle.agent?.getContextUsage());
    handle.piSteeringImages.length = 0;
    handle.piFollowUpImages.length = 0;
    const next = !handle.aborting && handle.followUps.length > 0;
    this.settle(handle, { turn, outcome, finalText }, { state: next ? "working" : outcome === "failed" ? "failed" : "idle", pendingDialog: null });
    for (const queued of handle.piQueued ?? []) this.settle(handle, { turn: queued, outcome, finalText });
    handle.piQueued = undefined;
    if (next) void this.serial(handle, async () => {
      if (this.stopping || handle.aborting || handle.record.session.state === "closed") return;
      const input = handle.followUps.shift();
      if (!input) return;
      try { this.start(handle, await this.sessionAgent(handle), input); }
      catch (error) { handle.record.active = input.turn; this.finish(handle, input.turn, error); }
    });
  }

  private settle(handle: SessionHandle, report: Settlement, patch: Partial<CodingSession> = {}): void {
    const index = handle.record.pending.indexOf(report.turn);
    if (index < 0) return;
    handle.record.pending.splice(index, 1);
    if (handle.record.requester.kind === "ghost") handle.record.reports.push(report);
    this.save(handle, patch);
    this.report(handle, report);
  }

  private report(handle: SessionHandle, report: Settlement): void {
    const event = { session: handle.record.session, ...report };
    for (const listener of this.settled) this.invoke(listener, event);
  }

  private makeHandle(record: CodingSessionRecord): SessionHandle {
    const directory = join(this.directory, record.session.id);
    const jobs = new CodingJobs(record.jobs, rows => {
      const previous = record.jobs;
      record.jobs = rows;
      try { this.options.ledger.putCodingSession(record); }
      catch (error) { record.jobs = previous; throw error; }
    }, error => this.options.log("coding job completion could not be stored", error));
    return { record, directory, jobs, files: new CodingFiles(record.session.cwd, join(directory, "artifacts")), listeners: new Set(),
      serial: Promise.resolve(), followUps: [], piSteeringImages: [], piFollowUpImages: [], aborting: false };
  }

  private transcript(handle: SessionHandle): Transcript {
    if (!handle.transcript) {
      const manager = (handle.manager = SessionManager.open(join(handle.directory, "session.jsonl"), handle.directory, handle.files.cwd));
      const transcript = new Transcript(manager, handle.files, item => this.publish(handle, { type: "item", item }));
      for (const interrupted of handle.record.interrupted) transcript.interrupted(interrupted.turn, interrupted.at);
      handle.transcript = transcript;
    }
    return handle.transcript;
  }

  private uiCatalog(handle: SessionHandle): string[] {
    const ui = this.options.ui;
    return ui?.registry.size ? ui.authority.catalog(handle.record.session.id, handle.record.requester, [...ui.registry.keys()]) : [];
  }

  private async sessionAgent(handle: SessionHandle): Promise<AgentSession> {
    const id = handle.record.session.id;
    const selection = await this.piSelection(handle);
    const { settings, external, uiNames, context, key } = this.resources(handle);
    if (handle.agent && handle.piResourcesKey === key) {
      await this.applyPiModel(handle, selection);
      this.applyPiSettings(handle.agent, settings);
      return handle.agent;
    }
    handle.agent?.dispose();
    handle.agent = undefined;
    await this.applyPiModel(handle, selection);
    const transcript = this.transcript(handle);
    const dialogs = (handle.dialogs = new Dialogs(dialog => this.dialogChanged(handle, dialog), () => !this.stopping && !handle.aborting && handle.record.active !== null));
    const agent = await this.makeAgent(handle, selection, settings, external, uiNames, context);
    handle.piResourcesKey = key;
    let steeringCount = 0;
    let followUpCount = 0;
    agent.subscribe(event => {
      try {
        if (event.type === "queue_update") {
          // Pi announces which queue dropped a user message immediately before
          // delivering it, so steering cannot consume the follow-up's images.
          if (!handle.aborting) {
            const images = steeringCount === event.steering.length + 1 ? handle.piSteeringImages.shift()
              : followUpCount === event.followUp.length + 1 ? handle.piFollowUpImages.shift() : undefined;
            if (images) transcript.queueImages(images);
          }
          steeringCount = event.steering.length;
          followUpCount = event.followUp.length;
        }
        transcript.receive(event);
        if (event.type === "compaction_end" && event.result) {
          this.piConfig.saveContext(id, agent.getContextUsage());
          transcript.display({ id: `compact:${newId()}`, kind: "notice", at: Date.now(), level: "info", text: "맥락을 압축했습니다." });
        }
        if (event.type === "message_end" && event.message.role === "assistant") {
          handle.lastAssistant = event.message;
          const { input, output, cost } = event.message.usage;
          this.account(handle, input, output, cost.total);
        }
      } catch (error) { this.options.log("coding transcript event failed", error); }
    });
    handle.agent = agent;
    return agent;
  }

  private async makeAgent(handle: SessionHandle, selected: CodingModelSelection, config: PiSettings, external: PiResources | undefined, uiNames: string[], context: ReturnType<typeof projectContext>): Promise<AgentSession> {
    const { files, dialogs } = handle;
    const id = handle.record.session.id;
    // The stored cwd is the starting location, including for older folderless sessions.
    const direct = handle.record.session.repo === null;
    const allowlist = config.toolAllowlist;
    const offered = uiNames.filter(name => !allowlist || allowlist.includes(name));
    const ui = this.options.ui;
    const uiTools = ui && offered.length ? codingUiTools(ui, offered, id, handle.record.requester, name => {
      const live = this.piConfig.toolAllowlist(id);
      return !this.stopping && !handle.aborting && (!live || live.includes(name)) ? handle.record.active : null;
    }) : [];
    const settings = SettingsManager.inMemory(sdkPiSettings(config));
    // Pi resolves resources only inside the Host's approved package snapshot.
    // The SDK's unrestricted context walk would also read parents and symlinks.
    const anchor = join(this.directory, "resources");
    mkdirSync(anchor, { recursive: true, mode: 0o700 });
    const skillPath: ((path: string) => string | null) | undefined = external?.additionalSkillPaths.length
      ? path => installedSkillPath(path, resources.getSkills().skills) : undefined;
    const jobTurn = () => {
      if (this.stopping || handle.aborting || handle.record.active === null) return null;
      const live = this.piConfig.toolAllowlist(id);
      if (live && (!live.includes("bash") || !live.includes("coding_job"))) return null;
      const { requester, active } = handle.record;
      if (requester.kind === "ghost" && !this.options.allowGhostJob?.(requester, id, active)) return null;
      return active;
    };
    const resources = new DefaultResourceLoader({ cwd: anchor, agentDir: anchor, settingsManager: settings,
      noSkills: true, noExtensions: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      additionalExtensionPaths: external?.additionalExtensionPaths,
      additionalSkillPaths: external?.additionalSkillPaths,
      additionalPromptTemplatePaths: external?.additionalPromptTemplatePaths,
      agentsFilesOverride: () => ({ agentsFiles: context }),
      extensionFactories: [toolExtension(files, dialogs!, skillPath, direct ? this.root : undefined),
        failureHint, handle.jobs.extension(jobTurn), createCodemodeExtension({ models: false }),
        pi => {
          pi.on("before_agent_start", event => {
            const interrupted = handle.record.interrupted.at(-1);
            if (!interrupted || handle.record.active !== interrupted.turn + 1) return;
            const unknown = handle.jobs.receipts().filter(job => job.status === "interrupted").length;
            return { systemPrompt: event.systemPrompt + `\nHost restart interrupted the preceding turn. ${unknown} background command(s) have unknown outcomes. Check current files and results before continuing; do not replay uncertain actions.` };
          });
        }],
    });
    await resources.reload();
    if (external) this.piExtensions.observe(external, resources);
    const error = resources.getExtensions().errors.find(error => error.path.startsWith("<inline:"));
    if (error) throw new Error(`coding extension initialization failed: ${error.error}`);
    const tools = allowlist ?? ["+codemode", "+coding_job", ...offered.map(name => `+${name}`)];
    const git = worktreeGit(handle.record.session);
    const job = handle.jobs.tool(backgroundRunner(this.root, files.cwd, git, this.hostPorts, direct), jobTurn);
    const { session } = await createAgentSession({ cwd: files.cwd, agentDir: anchor,
      model: selected.model, modelRuntime: selected.runtime, thinkingLevel: selected.thinking,
      resourceLoader: resources, settingsManager: settings,
      sessionManager: handle.manager!,
      // PowerShell has no Ghost execution boundary; never expose Pi's unwrapped implementation.
      tools, excludeTools: ["powershell"],
      customTools: [job, ...(direct ? [] : codingFileTools(files, this.root, skillPath)), codingBash(this.root, files.cwd, dialogs!, git, this.hostPorts, direct), ...uiTools],
    });
    try {
      await dialogs!.bind(session, error => {
        if (external) this.piExtensions.runtimeError(external, error);
        this.options.log("coding extension failed", error);
      });
    }
    catch (error) { session.dispose(); throw error; }
    return session;
  }

  private dialogChanged(handle: SessionHandle, dialog: CodingDialog | null): void {
    if (this.stopping || handle.record.active === null) return;
    this.save(handle, { state: dialog ? "waiting" : "working", pendingDialog: dialog });
    const turn = handle.record.active;
    if (dialog && handle.lastWaiting !== turn) {
      handle.lastWaiting = turn;
      const finalText = handle.lastAssistant?.content.filter(part => part.type === "text").map(part => part.text).join("\n").slice(0, 12_000) || null;
      this.report(handle, { turn, outcome: "waiting", finalText });
    }
  }

  private account(handle: SessionHandle, input: number, output: number, cost: number): void {
    const usage = handle.record.session.usage;
    this.save(handle, { usage: { input: usage.input + input, output: usage.output + output, cost: usage.cost + cost } });
  }

  /** The agent's model gives a new session its short name. The first-line name stays when the request fails or the owner renamed meanwhile. */
  private async nameFromModel(handle: SessionHandle, firstLine: string, text: string): Promise<void> {
    const controller = new AbortController();
    handle.naming = controller;
    try {
      const { title, usage } = await this.options.nameSession!(await this.piSelection(handle), text, controller.signal);
      if (this.stopping || controller.signal.aborted) return;
      this.account(handle, usage.input, usage.output, usage.cost);
      if (title && !handle.record.ownerNamed && handle.record.session.title === firstLine) this.save(handle, { title });
    } catch (error) {
      if (!controller.signal.aborted) this.options.log("coding session naming failed", error);
    } finally {
      if (handle.naming === controller) handle.naming = undefined;
    }
  }

  private require(id: string): SessionHandle {
    const handle = this.handles.get(id);
    if (!handle) throw notFound("coding session not found");
    return handle;
  }

  private writable(handle: SessionHandle): void {
    if (this.stopping) throw conflict("coding sessions are shutting down");
    if (handle.record.session.state === "closed") throw conflict("coding session is closed");
  }

  private serial<T>(handle: SessionHandle, task: () => Promise<T>): Promise<T> {
    const next = handle.serial.then(task);
    handle.serial = next.catch(() => {});
    return next;
  }

  private save(handle: SessionHandle, update: Partial<CodingSession>): CodingSession {
    const session = (handle.record.session = { ...handle.record.session, ...update, updatedAt: Date.now() });
    this.options.ledger.putCodingSession(handle.record);
    this.publish(handle, { type: "session", session });
    return session;
  }

  private publish(handle: SessionHandle, event: CodingEvent): void {
    for (const listener of handle.listeners) this.invoke(listener, event);
  }

  private invoke<T>(listener: (event: T) => void, event: T): void {
    try { listener(event); } catch (error) { this.options.log("coding session observer failed", error); }
  }
}
