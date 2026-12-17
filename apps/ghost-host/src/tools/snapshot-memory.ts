import { createHash, randomUUID } from "node:crypto";

const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
type View = { token: string; key: string; lines: string[] };

/** Bounded comparison state, never an authority to reuse refs or replay a write.
 * Only the freshly redacted tree may supply output. No former page text is stored. */
export class SnapshotMemory {
  private readonly views = new Map<string, View>();

  forget(id: string) { this.views.delete(id); }

  render(id: string, surface: string, tree: string, since?: string) {
    const base = this.views.get(id);
    this.forget(id);
    const lines = tree.split("\n");
    if (lines.length > 2000 || tree.length > 44_000) return tree;
    const next = { token: randomUUID(), key: hash(surface), lines: lines.map(hash) };
    this.views.set(id, next);
    if (this.views.size > 32) this.views.delete(this.views.keys().next().value!);
    const header = "Snapshot " + next.token + "\n";
    if (!base || base.key !== next.key || base.token !== since) return header + tree;
    let first = 0, tail = 0;
    const old = base.lines, fresh = next.lines;
    const limit = Math.min(old.length, fresh.length);
    while (first < limit && old[first] === fresh[first]) first++;
    if (first === old.length && first === fresh.length) return header + "Unchanged.";
    while (first + tail < limit && old[old.length - tail - 1] === fresh[fresh.length - tail - 1]) tail++;
    const replacement = lines.slice(first, fresh.length - tail);
    const patch = `After ${first} lines remove ${old.length - first - tail}, insert ${replacement.length}:\n${replacement.join("\n")}`;
    return header + (patch.length < tree.length ? patch : tree);
  }
}
