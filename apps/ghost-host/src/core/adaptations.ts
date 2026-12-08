import type { Adaptation } from "@ghost/contract";
import type { Ledger } from "../ledger/ledger.ts";
import type { MemoryStore } from "../stores/memory.ts";
import { digestOf } from "./ids.ts";

/** Keep the legacy row (including history) intact for recovery and older Hosts. Only the last non-cleared value becomes searchable. */
export function copyLegacyAdaptations(ledger: Ledger, memory: MemoryStore, log: (message: string, error?: unknown) => void): void {
  for (const ghost of ledger.ghosts()) {
    if (ghost.deletedAt !== null) continue;
    const notes = ledger.setting<Adaptation | null>(`adaptation:${ghost.id}`, null)?.notes;
    if (!notes?.trim()) continue;
    const digest = digestOf(notes);
    try {
      memory.write({ ghostId: ghost.id, path: `/me/legacy-local-notes-${digest.slice(0, 16)}.md`, content: notes, expectedHash: null,
        actor: "host", operationId: `legacy-adaptation:${ghost.id}:${digest}`, reason: "Preserve the former environment notes as searchable memory" });
    } catch (error) {
      // Capacity or a conflict must neither overwrite memory nor prevent the Host starting.
      log(`memory: could not copy legacy notes for Ghost ${ghost.id}; original retained`, error);
    }
  }
}
