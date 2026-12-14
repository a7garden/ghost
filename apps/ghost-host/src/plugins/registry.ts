import type { Extension } from "@earendil-works/pi-durable";

export type Audience = "direct" | "work" | "activity" | "review";
type Visibility = {
  active(names: readonly string[]): boolean;
  prefix(start: string): boolean;
  hostExecution: boolean;
  deferred: boolean;
};

/** Trusted Host code only. Audience narrows registration; it never grants a tool.
 * A plugin without explicit targets cannot participate in a review. */
export interface HostPlugin {
  extension: Extension;
  targets?: readonly Audience[];
  outsideProjectsOnly?: boolean;
  visible?(view: Visibility): boolean;
  instructions?: string | ((view: Visibility) => string);
}

export function installPlugins(plugins: readonly HostPlugin[], harden: (extension: Extension) => Extension) {
  const names = new Set<string>();
  const tools = new Set<string>();
  const audiences: Audience[] = ["direct", "work", "activity", "review"];
  const applies = (target: Audience, targets?: readonly Audience[]) =>
    targets ? targets.includes(target) || (target === "activity" && targets.includes("work")) : target !== "review";
  for (const { extension, targets } of plugins) {
    if (names.has(extension.name)) throw new Error(`Duplicate Host plugin: ${extension.name}`);
    names.add(extension.name);
    for (const target of audiences) {
      if (!applies(target, targets)) continue;
      for (const tool of extension.tools ?? []) {
        const key = target + ":" + tool.name;
        if (tools.has(key)) throw new Error(`Duplicate Host tool: ${key}`);
        tools.add(key);
      }
    }
  }
  const entries = plugins.map(plugin => ({ ...plugin, extension: harden(plugin.extension) }));
  function select(target: Audience, project: string | null) {
    return entries.filter(({ targets, outsideProjectsOnly }) => {
      if (outsideProjectsOnly && project !== null) return false;
      return applies(target, targets);
    });
  }
  return {
    extensions: entries.map(entry => entry.extension),
    for: (target: Audience, project: string | null) => select(target, project).map(entry => entry.extension),
    instructions: (target: Audience, project: string | null, view: Visibility) => select(target, project).flatMap(plugin => {
      if (!plugin.instructions || !plugin.visible?.(view)) return [];
      return typeof plugin.instructions === "string" ? plugin.instructions : plugin.instructions(view);
    }),
    has: (name: string) => names.has(name),
  };
}
