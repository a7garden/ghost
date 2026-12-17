import type { AgentActivity } from "@ghost/contract";
import type { Core } from "./core.ts";
import { CommandError } from "./errors.ts";

type Event = Exclude<AgentActivity, { source: "connected" }>;
type Listener = (event: Event) => void;

// An open activity tab is a passive tap, not a recorder or a second agent.
const viewers = new WeakMap<Core, Map<string, Set<Listener>>>();

export function watchAgent(core: Core, id: string, listener: Listener) {
  let channels = viewers.get(core);
  if (!channels) viewers.set(core, channels = new Map());
  let channel = channels.get(id);
  if (!channel) channels.set(id, channel = new Set());
  if (channel.size >= 4) throw new CommandError("conflict", "이미 네 기기에서 보고 있습니다.");
  channel.add(listener);
  return () => {
    if (channel.delete(listener) && !channel.size) channels.delete(id);
  };
}

export function showAgent(core: Core, id: string, event: Event) {
  const channel = viewers.get(core)?.get(id);
  if (!channel) return;
  for (const listener of channel) {
    // A disconnected viewer must never change the outcome of a tool.
    try { listener(event); } catch { channel.delete(listener); }
  }
}
