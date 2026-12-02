import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

/** A launchd process may not inherit the owner's toolchain paths. Never search the cwd or Host state. */
export function shellPath(root: string): string {
  const state = realpathSync(root);
  const inside = (path: string) => {
    const fromState = relative(state, path);
    return !isAbsolute(fromState) && fromState !== ".." && !fromState.startsWith(`..${sep}`);
  };
  const paths = new Set((process.env.PATH ?? "").split(":"));
  for (const bin of [".bun/bin", ".local/bin", ".cargo/bin"]) paths.add(join(homedir(), bin));
  for (const path of ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]) paths.add(path);
  for (const path of paths) {
    if (!isAbsolute(path) || inside(path)) paths.delete(path);
    else try { if (inside(realpathSync(path))) paths.delete(path); } catch { /* optional path may not exist */ }
  }
  return [...paths].join(":");
}
