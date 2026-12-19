import type { BrowserLoginFill, BrowserLoginSave, BrowserLoginShelf, LocalAccount, LocalAccountConnect, LoginChoice, MailDiscovery, PiInstall, PiPackage, PiPackageFlags, PiPackageOverrides, PiSessionConfig, PiSettings, PiSettingsOverrides, ShadeStatus } from '@ghost/contract';
import { shell, shellCall } from './shell';
import type {
  ApiError,
  ArtifactRef,
  CallAnswer,
  CallEngine,
  CallOffer,
  CallSpeechRequest,
  CallTranscript,
  Command,
  CommandOf,
  CompletedWorkMatch,
  CodingDialogAnswer,
  CodingEvent,
  CodingItem,
  CodingPrompt,
  CodingSession,
  CodingSessionCreate,
  ConnectionOAuthView,
  ConnectionOAuthClientInput,
  ConnectionOAuthStart,
  CommandResponse,
  NextMessageSuggestions,
  ConversationPage,
  LedgerEvent,
  LiveEvent,
  MemoryFile,
  MemoryRevision,
  MemoryView,
  Notification,
  LocalAuthImport,
  LocalAuthResult,
  LocalAuthSource,
  MetricsView,
  MetricsFilter,
  OAuthStatus,
  PageSummary,
  ProviderPreset,
  ProviderQuota,
  PageView,
  SkillCatalog,
  State,
  UpdateStatus,
  VaultContact,
  VaultItem,
  VaultItemKind,
  WorkDetail,
  VoiceSettings,
} from '@ghost/contract';
import type { BrowserInspection, BrowserPoint, AgentActivity } from '@ghost/contract';
import { receiveBrowserVideo } from './browser-video';
import { BROWSER_STREAM, BrowserRecords, restoreArticle, type ArticlePatch, type BrowserArticle, TERMINAL_BEARER_PREFIX, TERMINAL_PROTOCOL, type TerminalCreate, type TerminalView } from '@ghost/contract';
import type { FolderListing, WorkbenchChanges, WorkbenchFileDiff, WorkbenchState } from '@ghost/contract';

declare global {
  interface Window {
    /** Injected by the host into index.html for loopback requests. */
    __GHOST_TOKEN__?: string;
  }
}

export class HostError extends Error {
  constructor(readonly code: ApiError['code'] | 'network', message: string) {
    super(message);
    this.name = 'HostError';
  }
}

export type StreamHandlers = {
  /** The Host has installed its watchers. Live conversation frames have no replay cursor. */
  open(): void;
  ledger(event: LedgerEvent): void;
  live(event: LiveEvent): void;
  /** `after` is too old; refetch state. */
  reset(): void;
};

/** One owner write of a vault item. Secret fields are write-only; the host accepts them, no API returns them. */
export type VaultItemWrite = {
  kind: VaultItemKind;
  title: string;
  origin?: string;
  extraOrigins?: string[];
  username?: string;
  password?: string;
  totp?: string;
  card?: { number: string; expiry: string; cvc: string; name: string };
  contact?: VaultContact;
  value?: string;
  hints?: string;
  ghostIds?: string[];
};

/** One browser session the host keeps for a conversation (see `/api/browser/sessions`). */
export type BrowserSession = {
  conversationId: string;
  ghostId: string;
  engine: 'chrome';
  headed: boolean;
  embedded?: boolean;
  nativeWindow?: boolean;
  previewPort?: number;
  takeover?: string;
  /** The pending handoff question waiting on the owner for this conversation, when one is open. */
  handoffDecisionId: string | null;
};

/** One line of a session's live stream: a JPEG frame, the page the Ghost is on, or the session's end. */
export type BrowserLiveEvent =
  | BrowserArticle
  | { type: 'frame'; data: string | Blob | HTMLVideoElement; width: number; height: number }
  | { type: 'page'; url: string; title: string }
  | { type: 'end'; reason: string };

/** One owner input into a conversation's browser; coordinates are viewport CSS pixels. */
export type BrowserInput =
  | { type: 'mouse'; event: 'down' | 'up' | 'move' | 'wheel'; x: number; y: number; button?: 'left' | 'middle' | 'right' | 'none'; clickCount?: 1 | 2 | 3; deltaX?: number; deltaY?: number; modifiers?: number }
  | { type: 'key'; event: 'down' | 'up'; key: string; code: string; text?: string; keyCode?: number; modifiers?: number }
  | { type: 'text'; text: string }
  | { type: 'viewport'; width: number; height: number }
  | { type: 'navigate'; action: 'back' | 'forward' | 'reload' };

/**
 * Complete NDJSON lines out of one stream chunk against the previous remainder; the tail goes
 * back in. Blank lines disappear. Pure; tests pin chunks split mid-line.
 */
export function ndjsonLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const joined = buffer + chunk;
  const lines: string[] = [];
  let start = 0;
  for (;;) {
    const boundary = joined.indexOf('\n', start);
    if (boundary < 0) break;
    const line = joined.slice(start, boundary).trim();
    if (line) lines.push(line);
    start = boundary + 1;
  }
  return { lines, rest: joined.slice(start) };
}

/** The result of importing an Apple Passwords or Chrome CSV export. */
export type VaultImportResult = { imported: number; skipped: number; rejected: number };

/** One address on a mail header, as IMAP parsed it. */
export type MailAddr = { name: string; address: string };

/** One IMAP mailbox of a connection, with its special-use role when the server declares one. */
export type MailboxInfo = {
  path: string; name: string; delimiter: string | null;
  specialUse: 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'all' | 'flagged' | null;
  total: number | null; unseen: number | null;
};

/** What a mailbox listing says about one message. */
export type MailSummary = {
  uid: number; messageId: string | null; from: MailAddr | null; to: MailAddr[];
  subject: string; date: number; seen: boolean; flagged: boolean; answered: boolean;
  hasAttachments: boolean; size: number;
};

/** One message in full; the host reads with BODY.PEEK, so fetching never marks it seen. */
export type MailMessage = MailSummary & {
  uidValidity?: number;
  cc: MailAddr[]; replyTo: MailAddr[]; text: string; html: string | null;
  attachments: { part: string; filename: string; contentType: string; size: number }[];
};

/** Mail connections that hold a credential; `canSend` says SMTP is configured. */
export type MailAccounts = { accounts: { connectionId: string; name: string; address: string; canSend: boolean }[] };

/** One mailbox page, newest first; `nextBefore` feeds the next older page. */
export type MailPage = { mailbox: string; uidValidity: number; messages: MailSummary[]; nextBefore: number | null };

export type MailQuery = { mailbox: string; q?: string; before?: number; limit?: number };

export type MailSendCommand = CommandOf<'mail.send'>;
export type MailUpdateCommand = CommandOf<'mail.update'>;

export type CodingSessionModel = CodingSession['model'] & { name: string; thinking: string[] };
/** The model a new agent starts on: the owner's last choice, with its level when that was recorded. */
export type CodingLastModel = CodingSession['model'] & { thinking: CodingSession['thinking'] | null };
export type CodingSessionPatch = Partial<Pick<CodingSession, 'title' | 'model' | 'thinking'>>;
export type PiGlobalConfig = { tools: string[]; settings: PiSettings; canManagePackages: boolean; imageResizeAvailable: boolean };
export type PiSessionView = PiSessionConfig & { canManagePackages: boolean };
export type CodingSessionChanges = {
  files: { path: string; status: WorkbenchChanges['files'][number]['status'] | 'renamed'; additions: number; deletions: number }[];
  diff: string;
  truncated: boolean;
  commits: string[];
  dirty: boolean;
};

/** Combine caller cancellation and a resettable read deadline, including on WebKit without AbortSignal.any. */
function readDeadline(parent?: AbortSignal, ms = 30_000) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort, { once: true });
  let timer = setTimeout(abort, ms);
  return {
    signal: controller.signal,
    heartbeat() { clearTimeout(timer); timer = setTimeout(abort, ms); },
    dispose() { clearTimeout(timer); parent?.removeEventListener('abort', abort); },
  };
}

const codingSessionsPath = '/api/coding/sessions';
const codingSessionPath = (id: string) => `${codingSessionsPath}/${encodeURIComponent(id)}`;
const codingJson = (method: 'POST' | 'PATCH', input: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
});
const piPackagesPath = '/api/pi/packages';
const piPackagePath = (id: string) => `${piPackagesPath}/${encodeURIComponent(id)}`;
const piSessionPath = (id: string) => `/api/pi/sessions/${encodeURIComponent(id)}`;
const piJson = (method: 'POST' | 'PUT', input: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
});

/**
 * The only way the UI talks to the host. Same origin; the owner token comes from the
 * host-injected global. In `vite dev` the dev proxy adds it instead.
 */
export class HostClient {
  constructor(private readonly token: string | undefined = typeof window === 'undefined' ? undefined : window.__GHOST_TOKEN__) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}`, ...extra } : extra;
  }

  /**
   * Every Host request. The Host never redirects an API call; on the Cloudflare Access web origin
   * a redirect is Access sending an expired session to its login, which only a page load can follow.
   */
  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(path, { ...init, redirect: 'manual' });
    if (response.type === 'opaqueredirect') {
      window.location.reload();
      throw new HostError('forbidden', '다시 로그인해야 합니다.');
    }
    return response;
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await this.request(path, { ...init, cache: 'no-store', headers: this.headers(init.headers as Record<string, string> | undefined) });
    } catch (caught) {
      throw caught instanceof HostError ? caught : new HostError('network', 'Ghost 호스트에 연결할 수 없습니다.');
    }
    const body = (await response.json().catch(() => {
      if (response.ok) throw new HostError('network', '호스트 응답을 끝까지 읽지 못했습니다.');
      return null;
    })) as { error?: ApiError } | null;
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) throw new HostError(body?.error?.code ?? 'internal', body?.error?.message ?? `요청이 실패했습니다 (${response.status}).`);
    return body as T;
  }

  private read<T>(path: string, signal?: AbortSignal): Promise<T> {
    const deadline = readDeadline(signal);
    return this.json<T>(path, { signal: deadline.signal }).finally(deadline.dispose);
  }

  state(signal?: AbortSignal): Promise<State> {
    return this.read('/api/state', signal);
  }

  notification(id: string, signal: AbortSignal): Promise<Notification> {
    return this.json(`/api/notifications?${new URLSearchParams({ id })}`, { signal });
  }

  metrics(filter: MetricsFilter = {}): Promise<MetricsView> {
    const query = new URLSearchParams();
    if (filter.scopeId !== undefined) query.set('scopeId', filter.scopeId ?? '');
    if (filter.ghostId) query.set('ghostId', filter.ghostId);
    if (filter.slot) query.set('slot', filter.slot);
    if (filter.ruleId) query.set('ruleId', filter.ruleId);
    return this.json(`/api/metrics${query.size ? `?${query}` : ''}`);
  }

  /** Skills a Ghost may be given (owner only); 404 or empty when no skill root is configured. */
  skills(): Promise<SkillCatalog> {
    return this.json('/api/skills');
  }

  createTerminal(spec: TerminalCreate): Promise<{ id: string }> {
    return this.json('/api/terminals', codingJson('POST', spec));
  }

  terminals(signal?: AbortSignal): Promise<TerminalView[]> {
    return this.json('/api/terminals', { signal });
  }

  closeTerminal(id: string): Promise<{ ok: true }> {
    return this.json(`/api/terminals/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  openTerminalSocket(id: string, after: number | undefined): WebSocket {
    const url = new URL(`/api/terminals/${encodeURIComponent(id)}/stream`, window.location.href);
    if (after !== undefined) url.searchParams.set('after', String(after));
    return new WebSocket(url, this.token ? [TERMINAL_PROTOCOL, `${TERMINAL_BEARER_PREFIX}${this.token}`] : [TERMINAL_PROTOCOL]);
  }

  workbench(signal?: AbortSignal): Promise<WorkbenchState> {
    return this.json('/api/workbench', { signal });
  }

  /** Git changes of a project folder or an agent's working folder. */
  workbenchChanges(root: string, signal?: AbortSignal): Promise<WorkbenchChanges> {
    return this.json(`/api/workbench/changes?${new URLSearchParams({ root })}`, { signal, cache: 'no-store' });
  }

  /** Where a new agent of the project may work: repository tops first, then the project's own paths. */
  workbenchFolders(scopeId: string, signal?: AbortSignal): Promise<string[]> {
    return this.json(`/api/workbench/folders?${new URLSearchParams({ scopeId })}`, { signal });
  }

  workbenchFileDiff(root: string, path: string, signal?: AbortSignal): Promise<WorkbenchFileDiff> {
    return this.json(`/api/workbench/changes?${new URLSearchParams({ root, path })}`, { signal, cache: 'no-store' });
  }

  changeWorkbench(path: string, method: 'POST' | 'PATCH' | 'DELETE', input: { version: number }): Promise<WorkbenchState> {
    return this.json(`/api/workbench/${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  }

  folders(path: string | null, hidden: boolean, signal?: AbortSignal): Promise<FolderListing> {
    const query = new URLSearchParams({ ...(path ? { path } : {}), ...(hidden ? { hidden: '1' } : {}) });
    return this.json(`/api/folders${query.size ? `?${query}` : ''}`, { signal });
  }

  codingSessions(signal?: AbortSignal): Promise<CodingSession[]> {
    return this.json(codingSessionsPath, { signal });
  }

  createCodingSession(input: CodingSessionCreate): Promise<CodingSession> {
    return this.json(codingSessionsPath, codingJson('POST', input));
  }

  codingSession(id: string, signal?: AbortSignal): Promise<CodingSession> {
    return this.json(codingSessionPath(id), { signal });
  }

  patchCodingSession(id: string, input: CodingSessionPatch): Promise<CodingSession> {
    return this.json(codingSessionPath(id), codingJson('PATCH', input));
  }

  codingSessionItems(id: string, query: { after?: string; limit?: number }, signal?: AbortSignal): Promise<{ items: CodingItem[] }> {
    const params = new URLSearchParams();
    if (query.after !== undefined) params.set('after', query.after);
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    return this.json(`${codingSessionPath(id)}/items?${params}`, { signal });
  }

  promptCodingSession(id: string, input: CodingPrompt): Promise<{ disposition: 'started' | 'queued' }> {
    return this.json(`${codingSessionPath(id)}/prompt`, codingJson('POST', input));
  }

  abortCodingSession(id: string): Promise<CodingSession> {
    return this.json(`${codingSessionPath(id)}/abort`, { method: 'POST' });
  }

  closeCodingSession(id: string): Promise<CodingSession> {
    return this.json(`${codingSessionPath(id)}/close`, { method: 'POST' });
  }

  answerCodingSession(id: string, dialogId: string, answer: CodingDialogAnswer): Promise<{ ok: true }> {
    return this.json(`${codingSessionPath(id)}/dialogs/${encodeURIComponent(dialogId)}`, codingJson('POST', answer));
  }

  codingSessionChanges(id: string, signal?: AbortSignal): Promise<CodingSessionChanges> {
    return this.json(`${codingSessionPath(id)}/changes`, { signal });
  }

  codingModels(signal?: AbortSignal): Promise<{ models: CodingSessionModel[]; last: CodingLastModel | null }> {
    return this.json('/api/coding/models', { signal });
  }

  piSettings(signal?: AbortSignal): Promise<PiGlobalConfig> {
    return this.json('/api/pi/settings', { signal, cache: 'no-store' });
  }
  savePiSettings(settings: PiSettings): Promise<PiSettings> {
    return this.json('/api/pi/settings', piJson('PUT', settings));
  }
  piCommands(id?: string, signal?: AbortSignal): Promise<string[]> {
    return this.json(id ? `${piSessionPath(id)}/commands` : '/api/pi/commands', { signal, cache: 'no-store' });
  }
  piPackages(signal?: AbortSignal): Promise<PiPackage[]> {
    return this.json(piPackagesPath, { signal, cache: 'no-store' });
  }
  installPiPackage(input: PiInstall): Promise<PiPackage> {
    return this.json(piPackagesPath, piJson('POST', input));
  }
  savePiPackage(id: string, enabled: PiPackageFlags): Promise<PiPackage> {
    return this.json(piPackagePath(id), piJson('PUT', enabled));
  }
  removePiPackage(id: string): Promise<{ ok: true }> {
    return this.json(piPackagePath(id), { method: 'DELETE' });
  }
  piSession(id: string, signal?: AbortSignal): Promise<PiSessionView> {
    return this.json(piSessionPath(id), { signal, cache: 'no-store' });
  }
  savePiSession(id: string, overrides: PiSettingsOverrides): Promise<PiSessionView> {
    return this.json(piSessionPath(id), piJson('PUT', { overrides }));
  }
  compactPiSession(id: string): Promise<PiSessionView> {
    return this.json(`${piSessionPath(id)}/compact`, { method: 'POST' });
  }
  savePiSessionPackage(id: string, packageId: string, overrides: PiPackageOverrides): Promise<Record<string, PiPackageOverrides>> {
    return this.json(`${piSessionPath(id)}/packages/${encodeURIComponent(packageId)}`, piJson('PUT', overrides));
  }

  async codingSessionFile(id: string, path: string, signal?: AbortSignal): Promise<Blob> {
    const response = await this.request(`${codingSessionPath(id)}/file?${new URLSearchParams({ path })}`, {
      headers: this.headers(), cache: 'no-store', signal,
    });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) throw new HostError('not_found', '파일을 불러올 수 없습니다.');
    return response.blob();
  }

  /** The caller refetches items after the first event on each fetch-based SSE connection. */
  async subscribeCodingSession(id: string, onEvent: (event: CodingEvent) => void, signal: AbortSignal): Promise<void> {
    const response = await this.request(`${codingSessionPath(id)}/events`, {
      headers: this.headers({ Accept: 'text/event-stream' }), cache: 'no-store', signal,
    });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok || !response.body) {
      if (response.status === 404) throw new HostError('not_found', '코딩 세션을 찾을 수 없습니다.');
      if (response.status === 401 || response.status === 403) throw new HostError('forbidden', '코딩 세션을 열 수 없습니다.');
      throw new HostError('network', '코딩 세션에 연결할 수 없습니다.');
    }
    for await (const { data } of serverEvents(response.body)) {
      if (data) onEvent(JSON.parse(data) as CodingEvent);
    }
  }

  conversationSuggestions(conversation: string, signal?: AbortSignal): Promise<NextMessageSuggestions> {
    return this.json(`/api/suggestions?${new URLSearchParams({ conversation })}`, { signal });
  }
  /** The host's own release update state. */
  update(): Promise<UpdateStatus> {
    return this.json('/api/update');
  }
  /** Short-lived link for installing the offered iPhone app. */
  iosUpdateLink(): Promise<{ install: string; page: string }> {
    return this.json('/api/update/ios/link', { method: 'POST' });
  }


  /** Ask the host to check GitHub for a newer release; resolves after the check finishes. */
  checkUpdate(): Promise<UpdateStatus> {
    return this.json('/api/update/check', { method: 'POST' });
  }

  /** Start installing `version` in the background (202); refused while another phase is active. */
  installUpdate(version: string): Promise<UpdateStatus> {
    return this.json('/api/update/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version }),
    });
  }

  /** Cancel a download or a waiting install; refused during installing. */
  cancelUpdate(): Promise<UpdateStatus> {
    return this.json('/api/update/cancel', { method: 'POST' });
  }

  /** Switch auto-checking or replace (`token`) / remove (`token: null`) the stored GitHub token. */
  updateSettings(patch: { autoCheck?: boolean; token?: string | null }): Promise<UpdateStatus> {
    return this.json('/api/update/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  }

  conversation(id: string, before?: string | null, limit = 50, signal?: AbortSignal): Promise<ConversationPage> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set('before', before);
    return this.read(`/api/conversations/${encodeURIComponent(id)}?${query}`, signal);
  }

  work(id: string, signal?: AbortSignal): Promise<WorkDetail> {
    return this.read(`/api/works/${encodeURIComponent(id)}`, signal);
  }

  searchCompletedWorks(query: string, signal: AbortSignal): Promise<CompletedWorkMatch[]> {
    return this.json(`/api/works?${new URLSearchParams({ q: query })}`, { signal });
  }

  /** One Ghost's Host memory: the visible files and recent consolidation runs. */
  memory(ghostId: string): Promise<MemoryView> {
    return this.json(`/api/memory/${encodeURIComponent(ghostId)}`);
  }

  /** Every kept version of one memory file, deletes included. */
  memoryRevisions(ghostId: string, path: string): Promise<MemoryRevision[]> {
    return this.json(`/api/memory/${encodeURIComponent(ghostId)}/revisions?path=${encodeURIComponent(path)}`);
  }

  /**
   * Create or replace one memory file. `expectedHash` must match the stored version,
   * so an edit that raced another writer is refused instead of overwriting it.
   */
  memoryWrite(ghostId: string, input: { path: string; content: string; expectedHash: string | null; requestId?: string }): Promise<MemoryFile | null> {
    return this.json(`/api/memory/${encodeURIComponent(ghostId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), ...input }),
    });
  }

  /** Delete one memory file at its exact version; every revision is kept. */
  async memoryDelete(ghostId: string, path: string, expectedHash: string): Promise<void> {
    await this.json(`/api/memory/${encodeURIComponent(ghostId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, expectedHash, requestId: crypto.randomUUID() }),
    });
  }

  /** Ask the Host to consolidate this Ghost's memory at the next idle moment. */
  async memoryDream(ghostId: string): Promise<void> {
    await this.json(`/api/memory/${encodeURIComponent(ghostId)}/dream`, { method: 'POST' });
  }

  /** Document summaries of one space, newest edit last; `query` filters by title (owner only). */
  pages(scopeId: string, query?: string): Promise<PageSummary[]> {
    const params = new URLSearchParams();
    if (query) params.set('query', query);
    const suffix = params.size ? `?${params}` : '';
    return this.json(`/api/scopes/${encodeURIComponent(scopeId)}/pages${suffix}`);
  }

  /** One page's body and content hash, for editing and conflict detection (owner only). */
  page(scopeId: string, pageId: string): Promise<PageView> {
    return this.json(`/api/scopes/${encodeURIComponent(scopeId)}/pages/${encodeURIComponent(pageId)}`);
  }

  /** Send a command. Retrying the same call reuses its request id, so it never runs twice. */
  async send<T extends Record<string, unknown> = Record<string, unknown>>(command: Command, requestId: string = crypto.randomUUID(), options?: Pick<RequestInit, 'keepalive'>): Promise<T> {
    const response = await this.json<CommandResponse>('/api/commands', {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, command }),
    }).catch((error: unknown) => {
      if (error instanceof HostError) throw error;
      throw new HostError('internal', String(error));
    });
    if (!response.ok) throw new HostError(response.error.code, response.error.message);
    return response.result as T;
  }

  startCall(ghostId: string, engine?: CallEngine, requestId?: string): Promise<{ callId: string }> {
    return this.send({ type: 'call.start', ghostId, engine }, requestId);
  }

  activateCall(callId: string) {
    return this.send({ type: 'call.activate', callId });
  }

  endCall(callId: string, requestId: string, keepalive = false) {
    // A keepalive request can carry Authorization during pagehide; sendBeacon cannot.
    return this.send({ type: 'call.end', callId }, requestId, { keepalive });
  }

  setVoice(settings: Partial<VoiceSettings>) {
    return this.send({ type: 'voice.set', ...settings });
  }

  offer(callId: string, offer: CallOffer, signal: AbortSignal): Promise<CallAnswer> {
    return this.json(`/api/calls/${encodeURIComponent(callId)}/offer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(offer), signal,
    });
  }

  transcribe(callId: string, wav: ArrayBuffer, signal: AbortSignal): Promise<CallTranscript> {
    return this.json(`/api/calls/${encodeURIComponent(callId)}/transcribe`, {
      method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal,
    });
  }

  speak(callId: string, speech: CallSpeechRequest, signal: AbortSignal): Promise<ArrayBuffer> {
    return this.audio(`/api/calls/${encodeURIComponent(callId)}/speech`, speech, signal);
  }

  /** A few seconds of one voice, outside a call, for the voice picker. */
  previewVoice(engine: CallEngine, voice: string, signal: AbortSignal): Promise<ArrayBuffer> {
    return this.audio('/api/calls/preview', { engine, voice }, signal);
  }

  private async audio(path: string, body: unknown, signal: AbortSignal): Promise<ArrayBuffer> {
    let response: Response;
    try {
      response = await this.request(path, {
        method: 'POST', cache: 'no-store', signal,
        headers: this.headers({ 'Content-Type': 'application/json', Accept: 'audio/wav' }),
        body: JSON.stringify(body),
      });
    } catch (caught) {
      throw caught instanceof HostError ? caught : new HostError('network', 'Ghost 호스트에 연결할 수 없습니다.');
    }
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: ApiError } | null;
      throw new HostError(failure?.error?.code ?? 'internal', failure?.error?.message ?? `음성을 받을 수 없습니다 (${response.status}).`);
    }
    return response.arrayBuffer();
  }

  /** Bundled provider/model defaults; no account credentials or network discovery. */
  providerCatalog(): Promise<ProviderPreset[]> {
    return this.json('/api/providers/catalog');
  }

  /** Subscription usage read from each provider's own account; `refresh` skips the Host's short cache. */
  providerQuotas(refresh = false): Promise<ProviderQuota[]> {
    return this.json(`/api/providers/quota${refresh ? '?refresh=1' : ''}`);
  }

  /** Credentials other agents on the Host's Mac hold and Ghost can use; metadata only, never secret values. */
  localAuthSources(): Promise<LocalAuthSource[]> {
    return this.json('/api/providers/local-auth');
  }

  /** Copy one of them into its Ghost provider; `replace` confirms overwriting a credential that provider already holds. */
  importLocalAuth(input: LocalAuthImport): Promise<LocalAuthResult> {
    return this.json('/api/providers/local-auth/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  }

  /** Start a device-code login for one OpenAI provider (owner only); joining a pending session returns it unchanged. */
  startOAuth(providerId: string): Promise<OAuthStatus> {
    return this.json(`/api/providers/${encodeURIComponent(providerId)}/oauth`, { method: 'POST' });
  }

  /** Read the current device-code login status of one provider (owner only). */
  oauthStatus(providerId: string): Promise<OAuthStatus> {
    return this.json(`/api/providers/${encodeURIComponent(providerId)}/oauth`);
  }

  /** Cancel a pending device-code login (owner only). */
  cancelOAuth(providerId: string): Promise<OAuthStatus> {
    return this.json(`/api/providers/${encodeURIComponent(providerId)}/oauth`, { method: 'DELETE' });
  }

  /** Deliver a pasted authorization code to a browser-based login (Anthropic; owner only). */
  submitOAuthCode(providerId: string, code: string): Promise<OAuthStatus> {
    return this.json(`/api/providers/${encodeURIComponent(providerId)}/oauth/code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  }

  connectionOAuth(serviceId: string): Promise<ConnectionOAuthView> {
    return this.json(`/api/connection-oauth/${encodeURIComponent(serviceId)}`);
  }

  configureConnectionOAuth(serviceId: string, input: ConnectionOAuthClientInput): Promise<ConnectionOAuthView> {
    return this.json(`/api/connection-oauth/${encodeURIComponent(serviceId)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  }

  startConnectionOAuth(serviceId: string, input: ConnectionOAuthStart): Promise<ConnectionOAuthView> {
    return this.json(`/api/connection-oauth/${encodeURIComponent(serviceId)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  }

  cancelConnectionOAuth(serviceId: string): Promise<ConnectionOAuthView> {
    return this.json(`/api/connection-oauth/${encodeURIComponent(serviceId)}`, { method: 'DELETE' });
  }

  /** The owner's vault metadata; one-time items that expired are already gone. Values are never returned. */
  vaultItems(): Promise<{ items: VaultItem[] }> {
    return this.json('/api/vault/items');
  }

  /** Create one vault item and return its metadata. */
  vaultCreate(item: VaultItemWrite): Promise<VaultItem> {
    return this.json('/api/vault/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) });
  }

  /** Edit one vault item; omitted fields keep the stored value. Stored versions stay encrypted. */
  vaultUpdate(id: string, item: VaultItemWrite): Promise<VaultItem> {
    return this.json(`/api/vault/items/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) });
  }

  /** Delete one vault item and its history. */
  async vaultDelete(id: string): Promise<void> {
    await this.json(`/api/vault/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  /** Import an Apple Passwords or Chrome CSV export. */
  vaultImportCsv(csv: string): Promise<VaultImportResult> {
    return this.json('/api/vault/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
  }

  /**
   * Answer a secure-form question through the vault: item fields plus `save`. The
   * decision resolves with metadata only, so the ordinary answer path never sees a value.
   */
  async vaultRequestAnswer(decisionId: string, answer: Record<string, unknown>): Promise<void> {
    await this.json(`/api/vault/requests/${encodeURIComponent(decisionId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(answer) });
  }

  // Mail (메일): the owner's IMAP/SMTP accounts, read through the host.

  /** Mail connections that hold a credential; `canSend` says SMTP is configured. */
  mailAccounts(): Promise<MailAccounts> {
    return this.json('/api/mail/accounts');
  }

  /** One account's mailboxes, server order; the UI sorts special-use mailboxes first. */
  mailMailboxes(connectionId: string): Promise<{ mailboxes: MailboxInfo[] }> {
    return this.json(`/api/mail/${encodeURIComponent(connectionId)}/mailboxes`);
  }

  /** One mailbox's summaries, newest first; `before` pages older mail via `nextBefore`. */
  mailMessages(connectionId: string, query: MailQuery): Promise<MailPage> {
    const params = new URLSearchParams({ mailbox: query.mailbox });
    if (query.q) params.set('q', query.q);
    if (query.before !== undefined) params.set('before', String(query.before));
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    return this.json(`/api/mail/${encodeURIComponent(connectionId)}/messages?${params}`);
  }

  /** One message with headers and body; BODY.PEEK means this never marks it seen. */
  mailMessage(connectionId: string, mailbox: string, uid: number): Promise<MailMessage> {
    const params = new URLSearchParams({ mailbox, uid: String(uid) });
    return this.json(`/api/mail/${encodeURIComponent(connectionId)}/message?${params}`);
  }

  /** Download one attachment: fetch the bytes with the bearer token, then save them as a file. */
  async mailAttachment(connectionId: string, mailbox: string, uid: number, part: string, filename: string): Promise<void> {
    const params = new URLSearchParams({ mailbox, uid: String(uid), part });
    const response = await this.request(`/api/mail/${encodeURIComponent(connectionId)}/attachment?${params}`, { headers: this.headers() });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) throw new HostError('not_found', '첨부 파일을 저장하지 못했습니다.');
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /** mail.send through the command endpoint; a retried request id never sends twice. */
  mailSend(command: MailSendCommand, requestId?: string): Promise<{ messageId: string }> {
    return this.send<{ messageId: string }>(command, requestId);
  }

  /** mail.update: seen/flag state and mailbox moves. */
  mailUpdate(command: MailUpdateCommand): Promise<{ updated: number }> {
    return this.send<{ updated: number }>(command);
  }

  /** Local shell only. A tab key is not a CDP endpoint or an input grant. */
  browserPanel(panel: string, ready?: string) {
    return this.json<{ tab: string; conversationId?: string; previewPort?: number }>('/api/browser/panel/state', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ panel, ready }),
    });
  }

  /** The browser sessions the host keeps, one per conversation, with any pending handoff question. */
  browserSessions(): Promise<{ sessions: BrowserSession[]; previewPorts?: number[] }> {
    return this.json('/api/browser/sessions');
  }

  /**
   * The live NDJSON stream of one conversation's browser: JSON lines until the session or the
   * client ends. TextDecoderStream is missing in the iPhone shell's WKWebView, so the bytes
   * decode incrementally. 404 means the session is gone; abort `signal` to stop watching.
   */
  browserVideo(conversationId: string, event: (event: BrowserLiveEvent) => void, signal: AbortSignal) {
    return receiveBrowserVideo((offer, abort) => this.request(`/api/browser/sessions/${encodeURIComponent(conversationId)}/video`, {
      method: 'POST', signal: abort, cache: 'no-store', headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ offer }),
    }), event, signal);
  }

  closePreview(conversationId: string) {
    return this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/preview`, { method: 'DELETE' });
  }

  async watchAgent(conversationId: string, receive: (event: AgentActivity) => void, signal: AbortSignal) {
    const response = await this.request(`/api/browser/sessions/${encodeURIComponent(conversationId)}/activity`, {
      headers: this.headers(), cache: 'no-store', signal,
    });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (response.status === 401 || response.status === 403) throw new HostError('forbidden', '기기 연결을 확인해 주세요.');
    if (response.status === 404) throw new HostError('not_found', '이 대화에서는 활동 화면을 열 수 없습니다.');
    if (response.status === 409) throw new HostError('conflict', '다른 기기에서 활동 화면을 닫고 다시 열어 주세요.');
    if (!response.ok || !response.body) throw new HostError('network', '활동 화면을 열 수 없습니다.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) return;
        const parsed = ndjsonLines(buffer, decoder.decode(value, { stream: true }));
        buffer = parsed.rest;
        if (buffer.length > 8_010_000) throw new Error('Oversized activity record');
        for (const line of parsed.lines) if (!signal.aborted) receive(JSON.parse(line));
      }
    } finally { await reader.cancel().catch(() => {}); }
  }

  async browserLive(conversationId: string, fps: number, onEvent: (event: BrowserLiveEvent) => void, signal: AbortSignal, mirror = false): Promise<void> {
    let response: Response;
    try {
      response = await this.request(`/api/browser/sessions/${encodeURIComponent(conversationId)}/live?fps=${fps}${mirror ? '&mirror=1' : ''}`, { cache: 'no-store', headers: this.headers({ Accept: BROWSER_STREAM }), signal });
    } catch (caught) {
      throw caught instanceof HostError ? caught : new HostError('network', '브라우저 화면에 연결할 수 없습니다.');
    }
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok || !response.body) {
      throw response.status === 404
        ? new HostError('not_found', '브라우저 세션이 없습니다.')
        : new HostError(response.status === 409 ? 'conflict' : 'network', '브라우저 화면을 볼 수 없습니다.');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let baseline: BrowserArticle | undefined;
    const dispatch = (event: BrowserLiveEvent | ArticlePatch) => {
      if (event.type === 'mirror' || event.type === 'mirror-patch') {
        baseline = restoreArticle(baseline, event);
        onEvent(baseline);
      } else {
        if (event.type !== 'page' || event.url !== baseline?.url) baseline = undefined;
        onEvent(event);
      }
    };
    const records = response.headers.get('content-type')?.split(';')[0] === BROWSER_STREAM ? new BrowserRecords() : null;
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        if (records) {
          records.push(value, (bytes, width, height) => {
            if (width) dispatch({ type: 'frame', data: new Blob([bytes], { type: 'image/jpeg' }), width, height });
            else dispatch(JSON.parse(decoder.decode(bytes)));
          });
        } else {
          const parsed = ndjsonLines(buffer, decoder.decode(value, { stream: true }));
          buffer = parsed.rest;
          for (const line of parsed.lines) dispatch(JSON.parse(line));
        }
      }
    } finally { await reader.cancel().catch(() => {}); }
  }

  /** One owner input into a conversation's browser; the host validates the grammar again. */
  browserTakeover(conversationId: string, ticket: string) {
    return this.json<{ decisionId: string }>(`/api/browser/sessions/${encodeURIComponent(conversationId)}/takeover`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }),
    });
  }

  async browserInput(conversationId: string, input: BrowserInput, handoff?: string): Promise<void> {
    const query = handoff ? '?handoff=' + encodeURIComponent(handoff) : '';
    await this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/input${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }

  codingBrowser(id: string): Promise<{ conversationId: string }> {
    return this.json(`/api/browser/coding/${encodeURIComponent(id)}`, { method: 'POST' });
  }

  browserSearch(conversationId: string, query: string) {
    return this.json<{ url: string; title: string; snippet: string }[]>(`/api/browser/sessions/${encodeURIComponent(conversationId)}/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
    });
  }

  previousBrowserTabs(conversationId: string) {
    return this.json<{ tabs: string[] }>(`/api/browser/sessions/${encodeURIComponent(conversationId)}/previous`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
  }

  browserInspect(conversationId: string, point: BrowserPoint) {
    return this.json<BrowserInspection>(`/api/browser/sessions/${encodeURIComponent(conversationId)}/inspect`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(point),
    });
  }

  async browserOpen(conversationId: string, url: string, options: {
    embedded?: string; tab?: string; nativeWindow?: boolean; openDevTools?: boolean; resumeCookies?: boolean;
  } = {}): Promise<void> {
    await this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...options, url }) });
  }

  async browserSelect(conversationId: string, embedded: string, tab: string): Promise<void> {
    await this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/select`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({embedded,tab}) });
  }

  async browserWindow(conversationId: string): Promise<void> {
    await this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/window`, { method: 'POST' });
  }

  /** What the handoff card offers for the page the owner is on: saved logins, a just-captured login, matching Shade logins. */
  browserLogin(conversationId: string): Promise<BrowserLoginShelf> {
    return this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/login`);
  }

  /** Type one saved login field into the focused field of the conversation's browser, exactly as the owner typing it. */
  saveBrowserLogin(conversationId: string, input: BrowserLoginSave): Promise<LoginChoice> {
    return this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }

  async browserFill(conversationId: string, input: BrowserLoginFill): Promise<void> {
    await this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/fill`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }

  /** Copy one Shade login into the Ghost vault, granted to this conversation's Ghost; the password never reaches the UI. */
  importShadeLogin(conversationId: string, shadeItemId: string): Promise<LoginChoice> {
    return this.json(`/api/browser/sessions/${encodeURIComponent(conversationId)}/login/shade`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shadeItemId }) });
  }

  shadeStatus(): Promise<ShadeStatus> {
    return this.json('/api/shade');
  }

  setShadeSaveLogins(saveLogins: boolean): Promise<ShadeStatus> {
    return this.json('/api/shade', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ saveLogins }) });
  }

  /** How one mail address connects: provider, servers and sign-in method, resolved on the Host. */
  mailDiscovery(email: string): Promise<MailDiscovery> {
    return this.json(`/api/connect/mail?email=${encodeURIComponent(email)}`);
  }

  /** Accounts already signed in on the Host's Mac that can become a connection with one click. */
  localAccounts(): Promise<{ accounts: LocalAccount[] }> {
    return this.json('/api/connect/local');
  }

  connectLocalAccount(input: LocalAccountConnect): Promise<{ connectionId: string }> {
    return this.json('/api/connect/local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  }

  /** Upload owner message bytes; the returned reference can be passed to message.send. */
  uploadArtifact(file: File): Promise<ArtifactRef> {
    return this.json('/api/artifacts', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Ghost-File-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
  }

  /** Preview bytes without turning untrusted markup into a document on the app origin. Revoke when done. */
  async artifactUrl(digest: string, mediaType?: string): Promise<string> {
    const response = await this.request(`/api/artifacts/${digest}`, { headers: this.headers() });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) throw new HostError('not_found', '파일을 불러올 수 없습니다.');
    const blob = await response.blob();
    // Object URLs inherit our origin, not the download response's CSP. Keep SVG images on an opaque origin.
    const type = (mediaType ?? blob.type).split(';')[0].trim().toLowerCase();
    if (type === 'image/svg+xml') {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob.slice(0, blob.size, type));
      });
    }
    const preview = /^image\/(?:png|apng|gif|jpeg|webp|avif|bmp|x-icon|heic|heif)$/.test(type) || type === 'application/pdf';
    return URL.createObjectURL(blob.slice(0, blob.size, preview ? type : 'application/octet-stream'));
  }

  async artifactText(digest: string): Promise<string> {
    const response = await this.request(`/api/artifacts/${digest}`, { headers: this.headers() });
    if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
    if (!response.ok) throw new HostError('not_found', '파일을 불러올 수 없습니다.');
    return response.text();
  }

  /**
   * Server-sent events over fetch (EventSource cannot send a bearer token).
   * Resolves when the stream ends; abort `signal` to stop.
   */
  async stream(after: number, conversations: string[], handlers: StreamHandlers, signal: AbortSignal): Promise<void> {
    const query = new URLSearchParams({ after: String(after) });
    for (const id of conversations) query.append('conversation', id);
    // The Host sends a comment every 15s even when idle. A half-open socket may never report EOF.
    const idle = readDeadline(signal, 45_000);
    try {
      const response = await this.request(`/api/events?${query}`, {
        headers: this.headers({ Accept: 'text/event-stream' }), signal: idle.signal,
      });
      if (response.status === 401 && shell) void shellCall({ type: 'revoked' }).catch(() => {});
      if (!response.ok || !response.body || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
        void response.body?.cancel().catch(() => {});
        throw new HostError('network', '이벤트 스트림에 연결할 수 없습니다.');
      }
      handlers.open();
      for await (const { event, data } of serverEvents(response.body, idle.heartbeat)) {
        if (!data) continue;
        const payload = JSON.parse(data) as unknown;
        if (event === 'ledger') handlers.ledger(payload as LedgerEvent);
        else if (event === 'live') handlers.live(payload as LiveEvent);
        else if (event === 'reset') handlers.reset();
      }
    } finally { idle.dispose(); }
  }
}

async function* serverEvents(body: ReadableStream<Uint8Array>, heartbeat?: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    let buffer = '';
    let event = 'message';
    let data: string[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      heartbeat?.();
      buffer += decoder.decode(value, { stream: true });
      let start = 0;
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n', start)) {
        const line = buffer.slice(start, buffer[end - 1] === '\r' ? end - 1 : end);
        start = end + 1;
        if (!line) {
          if (data.length || event !== 'message') yield { event, data: data.join('\n') };
          event = 'message';
          data = [];
        } else if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      buffer = buffer.slice(start);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
