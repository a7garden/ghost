import { expect, test } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { loadConfig } from "../src/config.ts";
import { builtins } from "../src/plugins/index.ts";
import { installPlugins } from "../src/plugins/registry.ts";
import { createToolSet } from "../src/tools/index.ts";
import type { SandboxEnvFactory, VaultPort } from "../src/integrations/ports.ts";
import { harness, tempDir } from "./support.ts";

const unused = (): never => { throw new Error("composing plugins must not access secrets or run a command"); };
const sandbox: SandboxEnvFactory = { workspacePath: unused, envFor: unused, stageInputs: unused, release: unused };
const vault: VaultPort = { listFor: unused, itemFor: unused, reveal: unused, generateLogin: unused };

test("the same Host tool set works without plugins and accepts a vault port without a browser", () => {
  const { core, ledger } = harness();
  try {
    const ghost = core.createGhost({ name: "Owner", persona: "", tools: ["vault_list"] });
    const direct = ledger.conversation(ghost.directConversationId);
    const deps = { core, sandbox, documents: null, memory: null, skills: null };
    const bare = createToolSet({ ...deps, plugins: [] });
    const names = (tools: typeof bare) => tools.extensionsFor(direct, ghost, null).flatMap(extension => extension.tools?.map(tool => tool.name) ?? []);
    expect(names(bare)).toContain("present_ui");
    expect(names(bare)).not.toContain("work_create");
    expect(names(bare)).not.toContain("schedule_create");
    const standard = createToolSet(deps);
    expect(names(standard)).toContain("work_create");
    expect(names(standard)).toContain("schedule_create");
    const review = standard.extensionsFor({ ...direct, kind: "review" }, ghost, null);
    expect(review.map(item => item.name)).toEqual(["ghost.review", "ghost.skills"]);
    const work = standard.extensionsFor({ ...direct, kind: "work" }, ghost, null);
    expect(work.some(item => item.name === "ghost.schedules")).toBe(false);
    expect(work.some(item => item.name === "ghost.activities")).toBe(false);
    expect(names(bare)).not.toContain("vault_list");
    const plugins = builtins({ core, sandbox, vault });
    const withVault = createToolSet({ ...deps, plugins });
    expect(names(withVault)).toContain("vault_list");
    expect(names(withVault)).not.toContain("browser_open");
    const guidance = (names: string[]) => withVault.toolInstructionsFor?.(direct, ghost, new Set(names)) ?? "";
    expect(guidance([])).not.toContain("vault_list");
    expect(guidance(["vault_list"])).toContain("vault_list");
    expect(guidance(["vault_list"])).not.toContain("browser_fill_secret");
    expect(() => installPlugins([...plugins, ...plugins], extension => extension)).toThrow("Duplicate Host plugin");
  } finally { ledger.close(); }
});

test("browser.handoff is opt-out and rejects non-boolean values", () => {
  const root = tempDir();
  const load = (handoff?: unknown) => {
    writeFileSync(join(root, "config.json"), JSON.stringify({ browser: { executable: "test", handoff } }));
    return loadConfig({}, root).browser;
  };
  expect(load()?.handoff).toBeUndefined();
  expect(load(false)?.handoff).toBe(false);
  expect(() => load("false")).toThrow("invalid browser configuration");
});
