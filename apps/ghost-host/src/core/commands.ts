import { isDeepStrictEqual } from "node:util";
import { connectionCredentialScope, FallbackList, GhostToolList, SkillList, validate, type Command, type CommandRequest, type Connection, type Ghost, type GhostSource, type GhostState, type GhostTool, type Look, type ModelRef } from "@ghost/contract";
import { resolveGhostCreate } from "../packages/index.ts";
import { drawProject } from "./project-art.ts";
import type { Access } from "./access.ts";
import type { Core } from "./core.ts";
import { NoEffect, type CommandEffectTool } from "./effects.ts";
import type { DocumentsPort } from "../integrations/ports.ts";
import { CommandError, conflict, invalid } from "./errors.ts";
import { requireLiveIdentity } from "./single-ghost.ts";
import { digestOf, newId, sha256 } from "./ids.ts";
import { supportsAutomaticModels } from "../integrations/provider-catalog.ts";
import { validateConnectionConfig } from "../integrations/activity-sources.ts";
import { configurationCommand, reviseConfiguration, checkConfiguration, checkAttachments, connectionMetadata } from "./configuration.ts";
import type { MailService } from "../integrations/mail.ts";

export interface CommandContext {
  /** Origin a paired device should use, e.g. https://ghost.example.ts.net */
  publicOrigin: string;
  /** PDC vault access; null when the host runs without document support. */
  documents: DocumentsPort | null;
  mail?: MailService | null;
  /** Host-side authority check for an in-flight owner authorization; never model-supplied. */
  authorize?: () => void;
}

/** Pairing codes: 8 Crockford base32 characters, valid for 10 minutes. */
const PAIRING_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const PAIRING_TTL_MS = 10 * 60 * 1000;

export const hashSecret = (secret: string) => sha256(`ghost-secret/1\0${secret}`);

export function newPairingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => PAIRING_ALPHABET[byte % 32]).join("");
}

type Outcome = Record<string, unknown>;
type Flight = { principal: string; digest: string; outcome: Promise<Outcome> };
const inFlight = new WeakMap<Core, Map<string, Flight>>();

/** Ledger mutations and receipts share a commit; external operations use their domain journals. */
export async function execute(core: Core, access: Access, request: CommandRequest, context: CommandContext): Promise<Outcome> {
  const principal = access.principal.kind === "owner" ? "owner" : `device:${access.principal.deviceId}`;
  access.authorize(request.command);
  // Refuse credential answers before even deriving a command digest or reserving a receipt.
  if (request.command.type === "decision.resolve" && core.ledger.findDecision(request.command.decisionId)?.proposal?.secureForm
    && (request.command.outcome !== "deny" || request.command.answer !== undefined)) {
    throw conflict("use the secure form to answer this request; ordinary answers are not accepted");
  }
  const digest = digestOf(request.command);
  let flights = inFlight.get(core);
  if (!flights) inFlight.set(core, flights = new Map());
  const previous = core.ledger.request(request.requestId);
  const active = flights.get(request.requestId);
  for (const identity of [previous, active]) {
    if (identity && (identity.principal !== principal || identity.digest !== digest)) throw conflict("request id reused with a different command");
  }
  if (active) return active.outcome;
  if (previous?.state === "done") return previous.outcome;
  // Start on the next microtask, after publishing the same-process join point.
  const outcome = Promise.resolve().then(async () => {
    const asyncCommand = ["message.send", "message.cancel", "decision.resolve", "sandbox.control", "document.save", "avatar.create", "provider.delete", "connection.upsert", "connection.delete", "connection.test", "activity.run", "mail.send", "mail.update"].includes(request.command.type)
      || (request.command.type === "provider.upsert" && request.command.apiKey !== undefined);
    if (!asyncCommand) {
      return core.ledger.tx(() => {
        const result = reviseConfiguration(core, access.principal, request.command, () => runSync(core, access, request, context));
        core.ledger.putRequest(request.requestId, principal, digest, result);
        if (request.command.type === "scope.create" && typeof result.scopeId === "string") {
          const id = result.scopeId;
          core.ledger.afterCommit(() => void drawProject(core, id, "create"));
        }
        return result;
      });
    }
    if (!previous) core.ledger.tx(() => {
      let claim: Outcome = {};
      if (["document.save", "provider.upsert", "provider.delete", "connection.delete", "mail.send", "mail.update"].includes(request.command.type)
        || (request.command.type === "connection.upsert" && request.command.credential !== undefined)) {
        const ghost = core.ledger.defaultGhost();
        if (!ghost) throw conflict("a default Ghost is required to journal this command");
        claim.conversationId = ghost.directConversationId;
      }
      if (request.command.type === "connection.upsert") claim.connectionId = request.command.connectionId ?? newId();
      core.ledger.claimRequest(request.requestId, principal, digest, claim);
      if (request.command.type === "decision.resolve") core.decisions.resolveState(request.command.decisionId, { outcome: request.command.outcome, answer: request.command.answer });
    });
    const result = await runAsync(core, request, context, principal, digest);
    if (core.ledger.request(request.requestId)?.state === "done") return result;
    core.ledger.tx(() => {
      if (request.command.type === "sandbox.control") core.ledger.emit({ type: "sandbox", sandbox: core.sandbox.status(request.command.ghostId) });
      core.ledger.putRequest(request.requestId, principal, digest, result);
    });
    return result;
  });
  flights.set(request.requestId, { principal, digest, outcome });
  try {
    return await outcome;
  } finally {
    flights.delete(request.requestId);
  }
}


async function runAsync(core: Core, request: CommandRequest, context: CommandContext, principal: string, digest: string): Promise<Outcome> {
  const { ledger } = core;
  const { command, requestId } = request;
  switch (command.type) {
    case "message.send":
      // Pi admission identity is distinct from the API mutation/receipt transaction.
      await core.sendMessage(command.conversationId, command.text, requestId, command.attachments ?? [], command.scopeId, command.callId ?? null);
      void drawProject(core, ledger.conversation(command.conversationId).scopeId, "chat");
      return {};
    case "message.cancel":
      await core.effects.cancelMessage(command.conversationId, requestId);
      return {};
    case "decision.resolve":
      await core.run(`decision:${command.decisionId}`, () => core.decisions.finishResolution(command.decisionId));
      return {};
    case "activity.run":
      return core.run(`activity:request:${requestId}`, () => core.activities.run(command.activityId, { dryRun: command.dryRun, requestId }));
    case "mail.send":
    case "mail.update": {
      if (!context.mail) throw new CommandError("unavailable", "메일 서비스를 사용할 수 없습니다.");
      const mail = context.mail;
      const conversationId = ledger.request(requestId)!.outcome.conversationId as string;
      try {
        return await journalCommand(core, requestId, command, conversationId, async () => {
          if (command.type === "mail.send") return mail.send(command.connectionId, command);
          return mail.update(command.connectionId, command.mailbox, command.uids, command.action, command.target);
        });
      } catch (error) {
        if (error instanceof NoEffect) throw invalid(error.message);
        throw error;
      }
    }
    case "connection.upsert":
    case "connection.delete":
    case "connection.test": {
      const connectionId = command.type === "connection.upsert"
        ? ledger.request(requestId)!.outcome.connectionId as string
        : command.connectionId;
      if (!core.activitySources) throw new CommandError("unavailable", "source connections are not available");
      const sources = core.activitySources;
      // Wait for prior credential commits, then release the lane before OAuth refresh/probing.
      if (command.type === "connection.test") {
        const connection = await core.run(`connection:${connectionId}`, async () => ledger.connection(connectionId));
        return sources.test(connection);
      }
      return core.run(`connection:${connectionId}`, async () => {
        context.authorize?.();
        const previous = command.type === "connection.delete" || command.connectionId !== undefined
          ? ledger.connection(connectionId) : ledger.findConnection(connectionId);
        if (command.type === "connection.upsert") {
          try { validateConnectionConfig(command.config); }
          catch (error) { throw invalid(error instanceof Error ? error.message : "invalid connection configuration"); }
          if (command.credential !== undefined && command.credential !== null && (!command.credential || command.credential.length > 8192 || /[\r\n\0]/.test(command.credential))) {
            throw invalid("enter a non-empty token or app password without line breaks");
          }
          if (command.credential === undefined) {
            if (previous && digestOf(connectionCredentialScope(previous.config)) !== digestOf(connectionCredentialScope(command.config))) throw invalid("re-enter or explicitly remove the credential when changing account configuration");
            return ledger.tx(() => {
              const now = Date.now();
              ledger.putConnection({
                id: connectionId, name: command.name, config: command.config,
                ...(command.serviceId !== undefined ? { serviceId: command.serviceId } : previous?.serviceId !== undefined ? { serviceId: previous.serviceId } : {}),
                ...(command.iconUrl === null ? {} : command.iconUrl !== undefined ? { iconUrl: command.iconUrl } : previous?.iconUrl !== undefined ? { iconUrl: previous.iconUrl } : {}),
                hasCredential: previous?.hasCredential ?? false, credentialVersion: previous?.credentialVersion ?? null,
                createdAt: previous?.createdAt ?? now, updatedAt: now,
              });
              auditConnection(core, principal, command.type, previous, ledger.connection(connectionId));
              const result = { connectionId };
              ledger.putRequest(requestId, principal, digest, result);
              return result;
            });
          }
        }
        const conversationId = ledger.request(requestId)!.outcome.conversationId as string;
        const credential = command.type === "connection.delete" ? null : command.credential!;
        const credentialVersion = credential === null ? null : newId();
        const metadata = {
          serviceId: command.type === "connection.upsert" ? command.serviceId ?? previous?.serviceId : previous!.serviceId,
          iconUrl: command.type === "connection.upsert" ? command.iconUrl === null ? undefined : command.iconUrl ?? previous?.iconUrl : previous!.iconUrl,
        };
        const staged = ledger.tx(() => {
          const start = core.effects.beginCommand({ conversationId, requestId, tool: command.type, input: command, summary: `API ${command.type}` });
          if (start.kind === "replay") return { start, connection: null };
          const now = Date.now();
          const connection: Connection = {
            id: connectionId,
            name: command.type === "connection.upsert" ? command.name : previous!.name,
            config: command.type === "connection.upsert" ? command.config : previous!.config,
            ...(metadata.serviceId !== undefined ? { serviceId: metadata.serviceId } : {}),
            ...(metadata.iconUrl !== undefined ? { iconUrl: metadata.iconUrl } : {}),
            hasCredential: false, credentialVersion, createdAt: previous?.createdAt ?? now, updatedAt: now,
          };
          ledger.putConnection(connection);
          if (command.type === "connection.upsert") auditConnection(core, principal,
            `connection.upsert: credential ${credential === null ? "revocation" : "replacement"} requested`, previous, connection, true);
          core.activities.invalidateConnection(connectionId);
          return { start, connection };
        });
        if (staged.start.kind === "replay") return recordedCommandOutcome(staged.start.effect.state, staged.start.effect.result);
        try {
          // Disconnect and invalidate old source authority before touching the secret file.
          await sources.setCredential(connectionId, credential, credentialVersion);
          context.authorize?.();
          return ledger.tx(() => {
            if (command.type === "connection.delete") {
              ledger.deleteConnection(connectionId);
              auditConnection(core, principal, command.type, staged.connection, null);
            }
            else ledger.putConnection({ ...staged.connection!, hasCredential: credential !== null, updatedAt: Date.now() });
            const result = command.type === "connection.delete" ? {} : { connectionId };
            core.effects.finish(staged.start.effect.id, `api-result:${JSON.stringify(result)}`);
            ledger.putRequest(requestId, principal, digest, result);
            return result;
          });
        } catch {
          // Transport/filesystem errors may contain the supplied credential. Persist no raw text.
          const message = "connection credential change has an unknown outcome; reconcile it before retrying";
          core.effects.unknown(staged.start.effect.id, message);
          throw new CommandError("unavailable", message);
        }
      });
    }
    case "sandbox.control": {
      const ghost = ledger.ghost(command.ghostId);
      return journalCommand(core, requestId, command, ghost.directConversationId, async () => {
        await core.sandbox.control(command.ghostId, command.action);
        return {};
      });
    }
    case "document.save": {
      if (!context.documents) throw new CommandError("unavailable", "document scopes are not available");
      ledger.scope(command.scopeId);
      const documents = context.documents;
      const proposal = {
        scopeId: command.scopeId, title: command.title, body: command.body,
        profile: command.profile ?? "pdc-markdown/1", pageId: command.pageId, expectedHash: command.expectedHash,
      };
      const conversationId = ledger.request(requestId)!.outcome.conversationId as string;
      // Preflight failures are retryable. Once save starts, an uncertain write must be reconciled.
      const existing = ledger.effectByCall(conversationId, `api:${requestId}`);
      if (!existing) await documents.check(proposal);
      return journalCommand(core, requestId, command, conversationId, async () => {
        const page = await documents.save(proposal);
        return { pageId: page.pageId, hash: page.hash };
      });
    }
    case "avatar.create": {
      // Blob storage is content-addressed; an interruption can leave only an unreferenced blob.
      const [header, base64] = command.image.split(",", 2) as [string, string];
      const mediaType = header.slice("data:".length, header.indexOf(";"));
      const ref = await core.artifacts.put(Buffer.from(base64, "base64"), `${command.name}.${mediaType.split("/")[1]}`, mediaType);
      const avatar = { id: newId(), name: command.name, description: command.description, imageDigest: ref.digest, design: command.design ?? null, createdAt: Date.now() };
      return ledger.tx(() => {
        ledger.addArtifact(null, ref);
        ledger.putAvatar(avatar);
        const result = { avatarId: avatar.id };
        ledger.putRequest(requestId, principal, digest, result);
        return result;
      });
    }
    case "provider.upsert":
    case "provider.delete": {
      if (command.type === "provider.delete" && Object.values(ledger.settings().slots ?? {}).some(slot => [slot.model, ...slot.fallbacks].some(model => model.provider === command.providerId))) throw conflict("a model slot still references this provider");
      const conversationId = ledger.request(requestId)!.outcome.conversationId as string;
      const start = core.effects.beginCommand({ conversationId, requestId, tool: command.type, input: command, summary: command.type });
      if (start.kind === "replay") return recordedCommandOutcome(start.effect.state, start.effect.result);
      try {
        // Credentials live outside SQLite. Never repeat an interrupted replacement, which
        // could overwrite a newer OAuth login or API key. No secret enters the ledger.
        if (command.type === "provider.delete") core.secrets.put(command.providerId, null);
        else if (command.apiKey !== undefined) core.secrets.put(command.id, command.apiKey);
        return ledger.tx(() => {
          if (command.type === "provider.delete") ledger.deleteProvider(command.providerId);
          else ledger.putProvider({ id: command.id, kind: command.kind, name: command.name, baseUrl: command.baseUrl ?? null, models: command.models });
          ledger.emit({ type: "settings", settings: settingsView(core) });
          core.effects.finish(start.effect.id, "api-result:{}");
          ledger.putRequest(requestId, principal, digest, {});
          return {};
        });
      } catch (error) {
        core.effects.unknown(start.effect.id, error instanceof Error ? error.message : String(error));
        throw error;
      }
    }
    default:
      throw new Error(`synchronous command ${command.type} entered the async dispatcher`);
  }
}

function auditConnection(core: Core, principal: string, reason: string, before: Connection | null, after: Connection | null, force = false) {
  const previous = connectionMetadata(before);
  const next = connectionMetadata(after);
  if (!force && isDeepStrictEqual(previous, next)) return;
  core.ledger.putConfigRevision({
    id: newId(), entity: "connection", entityId: (after ?? before)!.id, before: previous, after: next,
    actor: principal === "owner" ? { kind: "owner", id: null } : { kind: "device", id: principal.slice("device:".length) },
    reason, at: Date.now(),
  });
}

/** Reuse the domain effect journal: pending/unknown writes never run a second time. */
async function journalCommand(core: Core, requestId: string, command: Extract<Command, { type: CommandEffectTool }>, conversationId: string, perform: () => Promise<Outcome>): Promise<Outcome> {
  const result = await core.effects.runCommand({
    conversationId, requestId, tool: command.type,
    input: command, summary: `API ${command.type}`,
  }, async () => `api-result:${JSON.stringify(await perform())}`);
  return recordedCommandOutcome("done", result);
}

function recordedCommandOutcome(state: string, result: string | null): Outcome {
  if (state !== "done" || !result?.startsWith("api-result:")) {
    throw conflict("the command outcome requires owner reconciliation; a reconciled effect is not an API success receipt");
  }
  return JSON.parse(result.slice("api-result:".length)) as Outcome;
}

function runSync(core: Core, access: Access, { command }: CommandRequest, context: CommandContext): Outcome {
  const { ledger } = core;
  const configuration = configurationCommand(core, command);
  if (configuration !== undefined) return configuration;
  switch (command.type) {
    case "call.start":
      return { callId: core.calls.start(requireLiveIdentity(core, command.ghostId).id, command.engine).id };

    case "call.activate":
      core.calls.activate(command.callId);
      return {};

    case "call.end":
      core.calls.end(command.callId, "hangup");
      return {};

    case "voice.set":
      core.calls.setVoice({ ...(command.engine === undefined ? {} : { engine: command.engine }), ...(command.voice === undefined ? {} : { voice: command.voice }) });
      ledger.emit({ type: "settings", settings: settingsView(core) });
      return {};

    case "conversation.create":
      return { conversationId: core.createDirectConversation(command.ghostId, command.title, command.scopeId).id };

    case "conversation.update": {
      const conversation = ledger.conversation(command.conversationId);
      requireLiveIdentity(core, conversation.ghostId);
      const next = {
        ...conversation,
        title: command.title ?? conversation.title,
        model: command.model === undefined ? conversation.model : command.model,
      };
      ledger.tx(() => ledger.putConversation(next));
      void core.lane(`conversation:${next.id}`, () => core.openConversation(next.id));
      return {};
    }

    case "work.create": {
      const ghost = requireLiveIdentity(core, command.ghostId);
      const origin = ledger.conversation(command.originConversationId ?? ghost.directConversationId);
      const work = core.works.createRoot({
        ghostId: ghost.id,
        title: command.title,
        brief: command.brief,
        scopeId: command.scopeId === undefined && origin.scopeId == null ? null : command.scopeId,
        attachments: command.attachments ?? [],
        slot: command.slot ?? null,
        retry: command.retry ?? null,
        acceptance: command.acceptance,
        deadlineAt: command.deadlineAt ?? null,
        budgetMinutes: command.budgetMinutes,
        originConversationId: origin.id,
        execution: command.execution,
      });
      return { workId: work.id };
    }

    case "work.update":
      core.works.update(command.workId, { title: command.title, brief: command.brief, acceptance: command.acceptance, deadlineAt: command.deadlineAt, budgetMinutes: command.budgetMinutes });
      return {};

    case "work.cancel":
      core.works.cancel(command.workId);
      return {};

    case "work.resume":
      core.works.resume(command.workId);
      return {};

    case "decision.delegate":
      core.decisions.delegate(command.decisionId);
      return {};

    case "decision.dismiss_question":
      core.decisions.dismissQuestion(command.decisionId);
      return {};

    case "message.send":
    case "message.cancel":
    case "decision.resolve":
    case "sandbox.control":
    case "document.save":
    case "avatar.create":
    case "provider.delete":
    case "connection.upsert":
    case "connection.delete":
    case "connection.test":
    case "activity.run":
    case "mail.send":
    case "mail.update":
      throw new Error(`async command ${command.type} entered a ledger transaction`);

    case "ghost.create": {
      if (core.singleGhost) throw invalid('Ghost 추가는 더 이상 지원하지 않습니다.');
      const resolved = resolveGhostCreate(core, command);
      const { type: _, ...fields } = resolved.command;
      const ghost = core.createGhost({ ...fields, source: resolved.source });
      return { ghostId: ghost.id };
    }

    case "ghost.update":
      updateGhost(core, requireLiveIdentity(core, command.ghostId).id, {
        name: command.name,
        persona: command.persona,
        model: command.model === undefined ? undefined : command.model,
        look: command.look,
        state: command.state,
        tools: command.tools,
        fallbacks: command.fallbacks,
        skills: command.skills,
        hostExecution: command.hostExecution,
        attachments: command.attachments,
      });
      return {};

    case "ghost.delete":
      if (core.singleGhost) throw invalid('보관된 Ghost 기록은 이 명령으로 지울 수 없습니다.');
      deleteGhost(core, command.ghostId);
      return {};

    case "ghost.adapt":
      throw invalid("환경 적응은 더 이상 편집하지 않습니다. Ghost 설정의 기억을 사용하세요.");

    case "ghost.apply_package": {
      if (core.singleGhost) throw invalid('Ghost 패키지는 더 이상 설치하지 않습니다.');
      const ghost = ledger.ghost(command.ghostId);
      if (ghost.deletedAt !== null) throw conflict(`${ghost.name} was deleted`);
      if (ghost.isDefault) throw conflict("the main Ghost was not installed from a package");
      if (ghost.source == null) throw conflict(`${ghost.name} was made by hand; there is no package to apply`);
      const pkg = core.packages.get(ghost.source.package);
      // Model, fallbacks, PC execution and memory are the owner's edits; the package owns the rest.
      updateGhost(core, ghost.id, { persona: pkg.persona, look: pkg.look, tools: pkg.tools, skills: pkg.skills, source: { package: pkg.name, version: pkg.version } });
      return {};
    }

    case "schedule.create":
      return { scheduleId: core.schedules.create({ ...command, ghostId: requireLiveIdentity(core, command.ghostId).id }).id };

    case "schedule.update":
      core.schedules.update(command.scheduleId, command);
      return {};

    case "schedule.delete":
      core.schedules.delete(command.scheduleId);
      return {};

    case "autonomy.set":
      core.autonomy.setEnabled(requireLiveIdentity(core, command.ghostId).id, command.enabled);
      return {};
    case "duty.switch":
      return { duty: core.duty.switch(command.onDuty) };
    case "duty.hours":
      return { duty: core.duty.setHours(command.hours) };
    case "activity.create":
      return { activityId: core.activities.create(command.config).id };

    case "activity.update":
      core.activities.update(command.activityId, command.expectedRevision, command.config);
      return {};

    case "activity.pause":
      core.activities.pause(command.activityId, command.paused, command.cancelRunning);
      return {};

    case "activity.delete":
      core.activities.delete(command.activityId);
      return {};

    case "activity.stop_all":
      if (command.ghostId !== undefined) ledger.ghost(command.ghostId);
      for (const activity of ledger.activities()) {
        if (activity.deletedAt === null && (command.ghostId === undefined || activity.ghostId === command.ghostId)) core.activities.pause(activity.id, true, true);
      }
      return {};


    case "scope.create": case "scope.update": case "scope.delete": case "scope.attach":
    case "slot.set": case "slot.delete": case "limits.set":
    case "rule.create": case "rule.update": case "rule.delete":
    case "mcp.create": case "mcp.update": case "mcp.delete": case "config.revert":
      throw new Error("configuration command was not handled");

    case "avatar.delete":
      if (ledger.ghosts().some((ghost) => ghost.look.avatarId === command.avatarId)) throw conflict("a Ghost still uses this avatar");
      ledger.tx(() => ledger.deleteAvatar(command.avatarId));
      return {};

    case "settings.update":
      ledger.tx(() => {
        if (command.toolSearchThreshold !== undefined) ledger.putSetting("toolSearchThreshold", command.toolSearchThreshold);
        if (command.defaultSlot !== undefined) ledger.putSetting("defaultSlot", command.defaultSlot);
        if (command.defaultModel !== undefined) ledger.putSetting("defaultModel", command.defaultModel);
        if (command.defaultFallbacks !== undefined) ledger.putSetting("defaultFallbacks", command.defaultFallbacks);
        if (command.noFallbackGhosts !== undefined) ledger.putSetting("noFallbackGhosts", [...new Set(command.noFallbackGhosts)]);
        if (command.reviewModel !== undefined) ledger.putSetting("reviewModel", command.reviewModel);
        if (command.memoryModel !== undefined) ledger.putSetting("memoryModel", command.memoryModel);
        if (command.nextMessageSuggestions !== undefined) ledger.putSetting("nextMessageSuggestions", command.nextMessageSuggestions);
        if (command.suggestionModel !== undefined) ledger.putSetting("suggestionModel", command.suggestionModel);
        if (command.ownerLanguage !== undefined) ledger.putSetting("ownerLanguage", command.ownerLanguage);
        if (command.approvals !== undefined) ledger.putSetting("approvals", command.approvals);
        if (command.limits !== undefined) ledger.putSetting("limits", { ...ledger.limits(), ...command.limits });
        checkConfiguration(core);
        ledger.emit({ type: "settings", settings: settingsView(core) });
      });
      for (const ghost of ledger.ghosts()) if (ghost.model === null) core.refreshGhost(ghost.id);
      return {};


    case "provider.upsert":
      ledger.putProvider({ id: command.id, kind: command.kind, name: command.name, baseUrl: command.baseUrl ?? null, models: command.models });
      ledger.emit({ type: "settings", settings: settingsView(core) });
      return {};

    case "device.pairing_start": {
      const code = newPairingCode();
      const expiresAt = Date.now() + PAIRING_TTL_MS;
      ledger.tx(() => ledger.insertPairing(hashSecret(code), expiresAt));
      return { code, expiresAt, origin: context.publicOrigin };
    }

    case "device.update": {
      const device = ledger.device(command.deviceId);
      ledger.tx(() => ledger.updateDevice({ ...device, name: command.name ?? device.name }));
      return {};
    }

    case "device.revoke":
      ledger.device(command.deviceId);
      ledger.tx(() => ledger.revokeDevice(command.deviceId, Date.now()));
      return {};

    case "device.push_register":
      if (access.principal.kind !== "device") throw invalid("only a paired device registers for push");
      ledger.tx(() => ledger.setPushToken(access.principal.kind === "device" ? access.principal.deviceId : "", command.token, command.environment));
      return {};

    case "device.alerts_update":
      if (access.principal.kind !== "device") throw invalid("only a paired device sets its alerts");
      ledger.tx(() => ledger.setDeviceAlerts(access.principal.kind === "device" ? access.principal.deviceId : "", command.alerts));
      return {};

    case "notification.read": {
      const now = Date.now();
      ledger.tx(() => {
        for (const id of command.notificationIds) {
          const notification = ledger.notification(id);
          if (notification.readAt === null) ledger.putNotification({ ...notification, readAt: now });
        }
      });
      return {};
    }

    case "goal.create": {
      const goal = core.goals.create(command);
      // A new direction is worth the main's next look; the wake path keeps its duty, budget and busy gates.
      ledger.afterCommit(() => core.autonomy.goalsChanged());
      return { goalId: goal.id };
    }

    case "goal.update":
      core.goals.update(command.goalId, { title: command.title, why: command.why, boundaries: command.boundaries, signal: command.signal, state: command.state });
      if (core.singleGhost && command.state === "active") ledger.afterCommit(() => core.autonomy.goalsChanged());
      return {};

    case "milestone.update":
      core.goals.settleByOwner(command.milestoneId, command.state, command.outcome);
      return {};
  }
  const exhaustive: never = command;
  throw new CommandError("invalid", `unknown command ${(exhaustive as Command).type}`);
}


/** One editable aspect of a Ghost; owner-only hostExecution is never passed by model tools. */
export interface GhostPatch {
  name?: string;
  persona?: string;
  model?: ModelRef | null;
  look?: Look;
  state?: GhostState;
  tools?: GhostTool[];
  fallbacks?: ModelRef[];
  skills?: string[];
  hostExecution?: boolean;
  attachments?: Ghost["attachments"];
  /** The package version last applied; only ghost.apply_package and config revert write it. */
  source?: GhostSource;
}

/**
 * The single Ghost-editing rule set, shared by the owner's `ghost.update` command and the main
 * Ghost's `ghost_update` tool. Re-opens the Ghost's live conversations so tool changes apply at once.
 */
export function updateGhost(core: Core, ghostId: string, patch: GhostPatch, exceptConversationId?: string): Ghost {
  const ghost = core.ledger.ghost(ghostId);
  if (ghost.deletedAt !== null) throw conflict(`${ghost.name} was deleted`);
  if (patch.state && patch.state !== "active" && ghost.isDefault) throw conflict("the main Ghost stays active");
  if (patch.tools !== undefined && !validate(GhostToolList, patch.tools)) throw invalid("tools must be a duplicate-free list of known tool names");
  if (patch.fallbacks !== undefined && !validate(FallbackList, patch.fallbacks)) throw invalid("fallbacks must be at most 3 models");
  if (patch.skills !== undefined && !validate(SkillList, patch.skills)) throw invalid("skills must be a duplicate-free list of skill names");
  if (patch.attachments) checkAttachments(core, patch.attachments);
  const next: Ghost = {
    ...ghost,
    name: patch.name ?? ghost.name,
    persona: patch.persona ?? ghost.persona,
    model: patch.model === undefined ? ghost.model : patch.model,
    look: patch.look ?? ghost.look,
    state: patch.state ?? ghost.state,
    tools: patch.tools ?? ghost.tools,
    fallbacks: patch.fallbacks ?? ghost.fallbacks,
    skills: patch.skills ?? ghost.skills,
    attachments: patch.attachments ?? ghost.attachments,
    hostExecution: patch.hostExecution ?? ghost.hostExecution ?? false,
    updatedAt: Date.now(),
    source: patch.source ?? ghost.source ?? null,
  };
  core.ledger.tx(() => {
    core.ledger.putGhost(next);
    // The main conversation is titled after its Ghost until the owner renames it.
    const main = core.ledger.conversation(ghost.directConversationId);
    if (next.name !== ghost.name && main.title === ghost.name) core.ledger.putConversation({ ...main, title: next.name });
  });
  core.refreshGhost(ghost.id, exceptConversationId);
  return next;
}

const LIVE_WORK_STATES = ["queued", "running", "waiting", "verifying", "blocked"] as const;

/**
 * Remove any Ghost other than the main one, whatever its state. Its row stays as a tombstone
 * (`deletedAt`, state retired) so past Works, conversations and effects keep their assignee;
 * its schedules go away in the same transaction.
 */
export function deleteGhost(core: Core, ghostId: string): void {
  const { ledger } = core;
  const ghost = ledger.ghost(ghostId);
  if (ghost.deletedAt !== null) return;
  if (ghost.isDefault) throw conflict("the main Ghost cannot be deleted");
  const live = ledger.worksInState(...LIVE_WORK_STATES);
  if (live.some((work) => work.ghostId === ghost.id)) throw conflict(`${ghost.name} still has live Work`);
  if (live.some((work) => work.acceptance.reviewer?.kind === "ghost" && work.acceptance.reviewer.ghostId === ghost.id)) {
    throw conflict(`${ghost.name} still reviews live Work`);
  }
  if (ledger.pendingDecisions().some((decision) => decision.ghostId === ghost.id)) throw conflict(`${ghost.name} still has pending decisions`);
  if (ledger.activities().some(activity => activity.ghostId === ghostId && activity.deletedAt === null) || ledger.policyRules().some(rule => rule.ghostId === ghostId || (rule.reviewer?.kind === "ghost" && rule.reviewer.ghostId === ghostId))) throw conflict("Ghost is still referenced by configuration");
  const now = Date.now();
  ledger.tx(() => {
    for (const schedule of ledger.schedules()) if (schedule.ghostId === ghost.id) ledger.deleteSchedule(schedule.id);
    ledger.putGhost({ ...ghost, state: "retired", deletedAt: now, updatedAt: now });
  });
  // A deleted Ghost can still be answering a direct message; deletion ends that run.
  for (const conversation of ledger.conversations({ ghostId: ghost.id })) if (conversation.busy) ledger.afterCommit(() => { void core.engine.abort(conversation.id); });
}

export function settingsView(core: Core) {
  core.codexCatalog.sync();
  const settings = core.ledger.settings();
  return {
    ...settings,
    providers: settings.providers.map((provider) => {
      const credential = core.secrets.credential(provider.id);
      const catalogIds = new Set(core.catalog.modelsFor({ ...provider, models: [] }, credential?.type).map(model => model.id));
      return {
        ...provider,
        configuredModels: provider.models,
        manualModelIds: provider.models.filter(model => !catalogIds.has(model.id)).map(model => model.id),
        automaticModels: supportsAutomaticModels(provider),
        models: core.catalog.modelsFor(provider, credential?.type),
        hasCredential: credential !== undefined,
        // api_key or oauth while a valid credential exists; the field disappears with it.
        ...(credential === undefined ? {} : { authType: credential.type }),
      };
    }),
  };
}
