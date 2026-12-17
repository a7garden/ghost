/** Ephemeral observations for the owner, never part of a model transcript or a capability. */
export interface AgentPoint {
  x: number; y: number; width: number; height: number;
  toX?: number; toY?: number;
  moving?: boolean;
}
export type AgentActivity =
  | { source: "connected"; browser: boolean }
  | { source: "browser"; action: "open" | "inspect" | "move" | "click" | "input" | "navigate" | "scroll" | "wait" | "closed"; point?: AgentPoint }
  | { source: "desktop"; action: "observe" | "click" | "input" | "scroll" | "drag" | "focus" | "protected";
      frame?: string; point?: AgentPoint; image?: { data: string; width: number; height: number } };
