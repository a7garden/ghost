import { defineDoc } from "@earendil-works/pi-durable";

/** Promotion is atomic with the passive assistant entry in the owner's transcript. */
export const WakeRepliesDoc = defineDoc({
  checkpointWhen: () => false,
  kind: "ghost.wake-replies", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: (): { byWake: Record<string, true> } => ({ byWake: {} }),
});
