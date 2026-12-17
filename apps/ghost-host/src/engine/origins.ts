import type { ArtifactRef, DocRef, MessageOrigin } from "@ghost/contract";
import { defineDoc, type EntryId } from "@earendil-works/pi-durable";

/** What the host recorded for one submitted input. */
export type OriginRecord = {
  origin: MessageOrigin;
  attachments: ArtifactRef[];
  scopes?: { id: string; name: string }[];
  spaces?: { id: string; name: string }[];
  scopeId?: string | null;
  docAttachments?: DocRef[];
  sourceConversationIds?: string[];
  /** Exact visible text; project context is only part of the model input. */
  text?: string;
  /** The call the message was spoken in. */
  callId?: string;
};

type Lookup = (ids: readonly string[]) => Promise<Map<EntryId, string>>;

/** Placement order need not match request order. Probe recent requests first for
 * the newest page, but stop only on an exact entry match or after exhausting them. */
export class OriginIndex {
  private readonly records = new Map<string, OriginRecord>();
  private readonly pending: string[] = [];
  private probing?: Promise<void>;
  readonly byEntry = new Map<EntryId, OriginRecord>();

  set(id: string, meta: OriginRecord) {
    if (!this.records.has(id)) this.pending.push(id);
    this.records.set(id, meta);
  }

  get(id: string) { return this.records.get(id); }

  async resolve(entry: EntryId, lookup: Lookup): Promise<OriginRecord | null> {
    while (!this.byEntry.has(entry) && this.pending.length) {
      // Page reads and live delivery can overlap. Share a batch, then each
      // reader rechecks its own entry before asking for any older requests.
      this.probing ??= this.probe(lookup).finally(() => { this.probing = undefined; });
      await this.probing;
    }
    return this.byEntry.get(entry) ?? null;
  }

  private async probe(lookup: Lookup) {
    const start = Math.max(0, this.pending.length - 64);
    const batch = this.pending.slice(start);
    const placements = await lookup(batch);
    for (const [entry, id] of placements) this.byEntry.set(entry, this.records.get(id)!);
    // Keep concurrent appends, and leave the batch retryable if the read failed.
    this.pending.splice(start, batch.length);
  }
}

/**
 * Origins of user messages, keyed by the host request id.
 *
 * Pi keeps the request id on the submission, never on the transcript entry, so the
 * engine writes this document before it admits the input: the origin is durable
 * before the message exists, and a crash can only leave a record for an input that
 * was never admitted. The entry is found again through the submission that placed
 * it, so a restarted host reads the same origin back.
 */
export const OriginsDoc = defineDoc<{ byRequest: Record<string, OriginRecord> }>({
  checkpointWhen: () => false,
  kind: "ghost.origins",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ byRequest: {} }),
});
