import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { serveBrowser } from "../src/api/browser.ts";
import { showAgent } from "../src/core/agent-activity.ts";
import { pageObservation } from "../src/integrations/browser-observation.ts";
import { SnapshotMemory } from "../src/tools/snapshot-memory.ts";
import { harness } from "./support.ts";

test("activity is ephemeral, per-conversation and stops on viewer revocation even without a browser", async () => {
  const { core, ledger } = harness();
  const id = core.createGhost({ name: "Viewer", persona: "" }).directConversationId;
  const url = new URL("http://host/api/browser/sessions/" + id + "/activity");
  let authorized = true;
  const open = () => serveBrowser(new Request(url), url, core, null, () => authorized);
  showAgent(core, id, { source: "desktop", action: "input" });
  const readers = await Promise.all(Array.from({ length: 4 }, async () => (await open()).body!.getReader()));
  try {
    expect((await open()).status).toBe(409);
    const reader = readers[0]!;
    const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
    expect(await next()).toEqual({ source: "connected", browser: false });
    showAgent(core, "elsewhere", { source: "desktop", action: "click" });
    showAgent(core, id, { source: "desktop", action: "observe" });
    expect(await next()).toEqual({ source: "desktop", action: "observe" });
    authorized = false;
    showAgent(core, id, { source: "desktop", action: "click" });
    expect((await reader.read()).done).toBe(true);
  } finally { await Promise.all(readers.map(reader => reader.cancel())); ledger.close(); }
});

test("snapshot deltas use only the last matching view and never echo removed text", () => {
  const views = new SnapshotMemory();
  const tree = ["header".repeat(80), "old value", "footer".repeat(80)].join("\n");
  const token = views.render("a", "origin", tree).split("\n")[0]!.slice(9);
  const next = tree.replace("old value", "new value");
  const patch = views.render("a", "origin", next, token);
  expect(patch).toContain("After 1 lines remove 1, insert 1:\nnew value");
  expect(patch).not.toContain("old value");
  expect(views.render("b", "origin", next, token)).toContain(next);
  expect(views.render("a", "origin", next, token)).toContain(next);
});

test("conditional read waits for an actual text change, coalesces mutations and disconnects", async () => {
  let changed!: () => void, stopped = false;
  const document = { body: { innerText: "loading" }, visibilityState: "visible" };
  const read = runInNewContext("(" + pageObservation + ")", {
    document, setTimeout, clearTimeout,
    MutationObserver: class {
      constructor(callback: () => void) { changed = callback; }
      observe() {}
      disconnect() { stopped = true; }
    },
  });
  const ready = read("wait", "ready");
  document.body.innerText = "ready";
  changed(); changed();
  expect(await ready).toBe(true);
  expect(stopped).toBe(true);
  document.visibilityState = "hidden";
  expect(read("url")).toBeNull();
});
