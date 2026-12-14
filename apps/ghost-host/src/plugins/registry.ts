import type { Extension } from "@earendil-works/pi-durable";

type Visibility = {
  active(names: readonly string[]): boolean;
  prefix(start: string): boolean;
  hostExecution: boolean;
};

/** Trusted Host code only. A plugin contributes a Pi extension and its scoped guidance,
 * not a new execution loop, permission system or store lifecycle. */
export interface HostPlugin {
  extension: Extension;
  visible(view: Visibility): boolean;
  instructions: string;
}

export function installPlugins(plugins: readonly HostPlugin[], harden: (extension: Extension) => Extension) {
  const names = new Set<string>();
  for (const { extension } of plugins) {
    if (names.has(extension.name)) throw new Error(`Duplicate Host plugin: ${extension.name}`);
    names.add(extension.name);
  }
  return {
    extensions: plugins.map(plugin => harden(plugin.extension)),
    instructions: (view: Visibility) => plugins.filter(plugin => plugin.visible(view)).map(plugin => plugin.instructions),
    has: (name: string) => names.has(name),
  };
}
