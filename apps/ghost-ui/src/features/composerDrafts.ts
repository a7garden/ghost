import type { CommandOf } from '@ghost/contract';
import type { HostClient } from '../host/client';

/** In-memory text and options only. Never cache file objects or write drafts to browser storage. */
export type DraftValues = {
  text: string;
  mode: 'talk' | 'work' | 'later';
  criteria: string;
  deadline: string;
  slot: string;
  retrySlot: string;
  laterAt: number | null;
  scopeIds: string[];
};

type Dispatch = CommandOf<'work.create'> | CommandOf<'schedule.create'>;
type Entry = DraftValues & {
  attempt?: { body: string; requestId: string };
  pending?: Promise<void>;
};

/** Conversation, project pane and a remount during submission all observe one attempt. */
export class ComposerDrafts {
  private entries = new Map<string, Entry>();

  get(id: string) { return this.entries.get(id); }

  remember(id: string, values: DraftValues) {
    const previous = this.entries.get(id);
    if (previous?.pending) return;
    this.entries.delete(id);
    if (!values.text && !values.criteria && !values.deadline && !values.scopeIds.length && values.mode === 'talk') return;
    this.entries.set(id, { ...values, attempt: previous?.attempt });
    if (this.entries.size > 64) {
      for (const [key, entry] of this.entries) {
        if (!entry.pending) { this.entries.delete(key); break; }
      }
    }
  }

  submit(client: Pick<HostClient, 'send'>, id: string, command: Dispatch) {
    const entry = this.entries.get(id);
    if (entry?.pending) return entry.pending;
    const body = JSON.stringify(command);
    const attempt = entry?.attempt?.body === body ? entry.attempt : { body, requestId: crypto.randomUUID() };
    const pending = client.send(command, attempt.requestId).then(() => {
      if (this.entries.get(id) === entry) this.entries.delete(id);
    }).finally(() => {
      if (entry) entry.pending = undefined;
    });
    if (entry) { entry.attempt = attempt; entry.pending = pending; }
    return pending;
  }
}

const windows = new WeakMap<HostClient, ComposerDrafts>();

export function composerDrafts(client: HostClient) {
  let drafts = windows.get(client);
  if (!drafts) { drafts = new ComposerDrafts(); windows.set(client, drafts); }
  return drafts;
}
