import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { watchAgent } from "../src/core/agent-activity.ts";
import { DESKTOP_TOOLS, type AgentActivity } from "@ghost/contract";
import type { Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi, ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";
import { loadConfig } from "../src/config.ts";
import { GhostControl } from "../src/integrations/desktop.ts";
import type { DesktopPort, DesktopResult } from "../src/integrations/ports.ts";
import { createDesktopTools } from "../src/tools/desktop.ts";
import type { CodingUiRegistry } from "../src/tools/ui-call.ts";
import { harness, tempDir, hostTaskId } from "./support.ts";

const ok = (data: unknown): DesktopResult => ({ ok: true, data, error: null, delivered: true });
const tree = (send = "Send", id = "sabc") => ({ role: "window", name: "Doc", children: [
  { role: "button", name: "Save", ref_id: `@${id}:e1` },
  { role: "button", name: send, ref_id: `@${id}:e2` },
  { role: "textfield", name: "Body", ref_id: `@${id}:e3`, value: "Draft" },
] });

function fakeDesktop() {
  const calls: { runtime: "agent-desktop" | "geist"; argv: string[]; args?: Record<string, unknown>; stdin?: string }[] = [];
  const state = {
    idle: 60, tree: tree(), snapshotId: "sabc", processInstance: "macos-proc-v1:1:2", extraInstance: false, windowVisible: true, geistPid: 10, windowAccessible: true, protectedScreen: false, screenLabel: "Delete",
    staleRefs: new Set<string>(), geistError: null as null | { code: string; message: string },
    beforeDispatch: null as null | ((runtime: "agent-desktop" | "geist", command: string) => void),
  };
  const retained = new Map<string, { role: string; name: string }>();
  const port: DesktopPort = {
    async agentDesktop(argv, options) {
      state.beforeDispatch?.("agent-desktop", argv[0]!);
      options?.authorize?.();
      calls.push({ runtime: "agent-desktop", argv, stdin: options?.stdin });
      if (argv[0] === "list-apps") return ok([
        { name: "TextEdit", bundle_id: "com.apple.TextEdit", pid: 10, process_instance: state.processInstance, presentation: "regular" },
        { name: "Ghost", bundle_id: "dev.projectoxi.ghost", pid: 11, presentation: "regular" },
        ...(state.extraInstance ? [{ name: "TextEdit", bundle_id: "com.apple.TextEdit", pid: 12, process_instance: `${state.processInstance}:12`, presentation: "regular" }] : []),
      ]);
      if (argv[0] === "list-windows") return ok([
        { id: "w-100", pid: 10, process_instance: state.processInstance, title: "Doc", visible: state.windowVisible, accessible: state.windowAccessible },
        { id: "w-200", pid: 11, title: "Ghost", visible: true },
        ...(state.extraInstance ? [{ id: "w-101", pid: 12, process_instance: `${state.processInstance}:12`, title: "Other Doc", visible: true }] : []),
      ]);
      const session = argv[argv.indexOf("--session") + 1];
      if (argv[0] === "snapshot") {
        for (const node of state.tree.children) retained.set(`${session}:${node.ref_id}`, { role: node.role, name: node.name });
        return ok({ app: "TextEdit", snapshot_id: state.snapshotId, window: { id: "w-100" }, tree: state.tree, complete: true });
      }
      if (argv[0] === "get" || (argv[0] === "click" && state.staleRefs.has(argv[1]!))) {
        const element = retained.get(`${session}:${argv[1]}`);
        if (!element || state.staleRefs.has(argv[1]!)) return { ok: false, data: null, error: { code: "STALE_REF", message: "Original object was removed" }, delivered: false };
        return ok({ value: argv[argv.indexOf("--property") + 1] === "role" ? element.role : element.name });
      }
      return ok({});
    },
    async geist(tool, args, options) {
      state.beforeDispatch?.("geist", tool);
      options?.authorize?.();
      calls.push({ runtime: "geist", argv: [tool], args });
      if (tool === "get_app_state") return ok({
        snapshot_id: `screen-${calls.length}`, app: { bundle_id: "com.apple.TextEdit", pid: Number(String(args.app).slice(4)) },
        window: { id: args.window_id, title: "Doc", bounds: { x: 100, y: 50, width: 800, height: 600 } },
        image: { data: "iVBORw0KGgo=", width: 1600, height: 1200 },
        nodes: [
          { title: state.screenLabel, description: "", value: null, bounds: { x: 500, y: 350, width: 100, height: 40 } },
          ...(state.protectedScreen ? [{ role: "AXSecureTextField", title: "Password", value: null, bounds: { x: 200, y: 100, width: 100, height: 30 } }] : []),
          { title: "Document body", description: "", value: null, bounds: { x: 100, y: 50, width: 800, height: 600 } },
        ],
      });
      if (state.geistError) return { ok: false, data: null, error: { code: state.geistError.code, message: state.geistError.message }, delivered: false };
      if (tool === "list_windows") return ok({ app: { pid: state.geistPid }, windows: [{ id: 100, pid: state.geistPid, on_screen: state.windowVisible }] });
      if (tool === "switch_space") return ok({ window_id: args.window_id, on_screen: true });
      return ok({});
    },
    async status() { return { accessibility: true, screenRecording: true, idleSeconds: state.idle }; },
    async image() { return { data: "scaled", mimeType: "image/jpeg", width: 400, height: 300 }; },
    async shutdown() {},
  };
  return { port, calls, state };
}

function fixture() {
  const h = harness();
  const desktop = fakeDesktop();
  const registry: CodingUiRegistry = new Map();
  const extension = createDesktopTools(h.core, desktop.port, registry);
  const ghost = h.core.createGhost({ name: "Operator", persona: "" });
  h.ledger.tx(() => h.ledger.putGhost({ ...ghost, tools: [...DESKTOP_TOOLS], hostExecution: true }));
  h.ledger.setPiConversationId(ghost.directConversationId, "pi-desktop");
  const other = h.core.createGhost({ name: "Other", persona: "" });
  h.ledger.tx(() => h.ledger.putGhost({ ...other, tools: [...DESKTOP_TOOLS], hostExecution: true }));
  h.ledger.setPiConversationId(other.directConversationId, "pi-other");
  let seq = 0;
  const call = async (name: string, args: unknown = {}, pi = "pi-desktop", callId = `call-${++seq}`, abortSignal?: AbortSignal): Promise<ToolExecutionResult | ToolPark> => {
    const tool = extension.tools!.find((t) => t.name === name)!;
    return tool.execute(args as never, { conversationId: pi, callId, taskId: hostTaskId() } as unknown as ToolExecutionApi, { abortSignal } as Context);
  };
  const said = (result: ToolExecutionResult | ToolPark) => (result.output ?? []).map((part) => part.type === "text" ? part.text : "").join("\n");
  const ownerCall = async (name: string, args: unknown = {}, pi = "pi-desktop", callId = `owner-call-${++seq}`, abortSignal?: AbortSignal) => {
    const proposed = await call(name, args, pi, callId, abortSignal);
    const conversation = h.ledger.conversationByPiId(pi)!;
    const effect = h.ledger.effectByCall(conversation.id, callId);
    const decision = effect ? h.ledger.pendingDecisions({ effectId: effect.id })[0] : null;
    if (!decision) return proposed;
    await h.core.decisions.resolve(decision.id, { outcome: "approve" });
    return call(name, args, pi, callId, abortSignal);
  };
  const focusBody = async () => {
    await call("desktop_snapshot", { app: "TextEdit" });
    expect((await ownerCall("desktop_click", { ref: "@sabc:e3" })).isError).toBeFalsy();
  };
  return { ...h, ...desktop, ghost, call, ownerCall, focusBody, said, registry };
}

describe("PC control tools", () => {
  test("viewers see a matched window and drag in image pixels, never the physical screen_id or protected image", async () => {
    const f = fixture();
    const events: AgentActivity[] = [];
    const stop = watchAgent(f.core, f.ghost.directConversationId, event => events.push(event));
    try {
      const capture = () => f.call("desktop_screenshot", { app: "TextEdit" });
      const id = /screen_id (\S+):/.exec(f.said(await capture()))![1]!;
      await f.ownerCall("desktop_pointer", { action: "drag", screen_id: id, x: 20, y: 30, to_x: 55, to_y: 65 });
      expect(events[0]).toMatchObject({ source: "desktop", action: "observe", image: { width: 400, height: 300 } });
      expect(events[1]).toMatchObject({ action: "drag", frame: (events[0] as { frame: string }).frame,
        point: { x: 20, y: 30, toX: 55, toY: 65, width: 400, height: 300 } });
      expect(JSON.stringify(events)).not.toContain(id);
      f.state.protectedScreen = true;
      await capture();
      expect(events.at(-1)).toEqual({ source: "desktop", action: "protected" });
    } finally { stop(); f.ledger.close(); }
  });
  test("coding reuses Host refs but neither opens a deferred effect nor dispatches stale input", async () => {
    const f = fixture();
    const hostConversationId = f.ghost.directConversationId;
    let current = true;
    const execute = (name: string, args: Record<string, unknown>, callId: string) => f.registry.get(name)!.execute(args, {
      hostConversationId, callId, taskId: "coding-turn",
      assertCurrent() { if (!current) throw new Error("Coding turn changed"); },
    });
    await f.call("desktop_snapshot", { app: "TextEdit" });
    const deferred = await execute("desktop_click", { ref: "@sabc:e1" }, "coding-deferred");
    expect(f.said(deferred)).toContain("Ask Ghost");
    expect(f.ledger.pendingDecisions()).toHaveLength(0);
    expect(f.ledger.effectByCall(hostConversationId, "coding-deferred")).toBeNull();
    const args = { ref: "@sabc:e1", direction: "down" };
    expect(f.said(await execute("desktop_scroll", args, "coding-scroll"))).toBe("Scrolled down");
    expect(f.ledger.effectByCall(hostConversationId, "coding-scroll")?.state).toBe("done");
    f.state.beforeDispatch = (_runtime, command) => { if (command === "scroll") current = false; };
    expect(f.said(await execute("desktop_scroll", args, "coding-stale"))).toContain("Coding turn changed");
    expect(f.ledger.effectByCall(hostConversationId, "coding-stale")?.state).toBe("denied");
    expect(f.calls.filter((call) => call.argv[0] === "scroll")).toHaveLength(1);
    expect(f.calls.some((call) => call.argv[0] === "click")).toBe(false);
  });

  test("coding withholds desktop image output if authority ends after dispatch", async () => {
    const f = fixture();
    const abort = new AbortController();
    const image = f.port.image;
    f.port.image = async (...args) => { const scaled = await image(...args); abort.abort(); return scaled; };
    const shot = await f.registry.get("desktop_screenshot")!.execute({ app: "TextEdit" }, {
      hostConversationId: f.ghost.directConversationId, taskId: "coding-turn", callId: "coding-shot", assertCurrent() {},
    }, abort.signal);
    expect(f.said(shot)).toContain("cancelled");
    expect(shot.output?.some((part) => part.type === "image")).toBe(false);
  });

  test("need the owner's PC execution grant and never observe Ghost itself", async () => {
    const f = fixture();
    f.ledger.tx(() => f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), hostExecution: false }));
    const refused = await f.call("desktop_apps");
    expect(refused.isError).toBe(true);
    expect(f.said(refused)).toContain("PC 직접 실행");
    expect(f.calls).toHaveLength(0);

    f.ledger.tx(() => f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), hostExecution: true }));
    const apps = f.said(await f.call("desktop_apps"));
    expect(f.calls[0]).toMatchObject({ runtime: "geist", argv: ["list_apps"], args: { with_windows: true } });
    expect(apps).toContain("TextEdit");
    expect(apps).not.toContain("projectoxi");
    const ghost = await f.call("desktop_snapshot", { app: "Ghost" });
    expect(f.said(ghost)).toContain("outside PC control");
    expect(f.calls.some((c) => c.argv[0] === "snapshot")).toBe(false);
    expect(f.said(await f.call("desktop_snapshot", { app: "TextEdit", window_id: "w-200" }))).toContain("does not belong");
  });

  test("refs act only in the conversation that observed them; sending goes to the owner", async () => {
    const f = fixture();
    expect(f.said(await f.call("desktop_snapshot", { app: "TextEdit" }))).toContain('button "Send" @sabc:e2');
    expect(f.said(await f.ownerCall("desktop_click", { ref: "@sabc:e1" }))).toBe("Clicked");
    expect(f.said(await f.call("desktop_click", { ref: "@sabc:e2" }))).toContain("desktop-click-irreversible");
    expect(f.said(await f.call("desktop_click", { ref: "@sabc:e1" }, "pi-other"))).toContain("not from a desktop_snapshot of this conversation");
    await f.ownerCall("desktop_fill", { ref: "@sabc:e3", text: "--app Ghost" });
    expect(f.calls.filter((c) => c.argv[0] === "click").map((c) => c.argv.slice(0, 2))).toEqual([["click", "@sabc:e1"]]);
    // Text travels on stdin, never as an argument agent-desktop could read as a flag.
    expect(f.calls.find((c) => c.argv[0] === "set-value")).toMatchObject({ stdin: "--app Ghost" });
    expect(f.said(await f.ownerCall("desktop_press", { app: "TextEdit", keys: "return" }))).toBe("Key sent");
  });

  test("physical input maps image pixels to window points and uses each screen once", async () => {
    const f = fixture();
    const screenId = () => /screen_id (\S+):/.exec(f.said(lastScreenshot))![1]!;
    let lastScreenshot = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect(lastScreenshot.output?.some((part) => part.type === "image")).toBe(true);
    // The 400×300 image of an 800×600 window: image pixels are half a window point.
    expect(f.said(await f.ownerCall("desktop_pointer", { screen_id: screenId(), action: "double_click", x: 10, y: 20, modifiers: "cmd" }))).toBe("Pointer double_click delivered");
    expect(f.calls.filter((c) => c.argv[0] === "click").at(-1)!.args).toMatchObject({ app: "pid:10", background: true, x: 20, y: 40, click_count: 2, key: "super" });
    expect(f.said(await f.call("desktop_pointer", { screen_id: screenId(), action: "click", x: 10, y: 20 }))).toContain("used or expired");

    lastScreenshot = await f.call("desktop_screenshot", { app: "TextEdit" });
    // "Delete" spans window points 400–500 × 300–340, image pixels 200–250 × 150–170.
    expect(f.said(await f.call("desktop_pointer", { screen_id: screenId(), action: "click", x: 210, y: 160 }))).toContain("desktop-pointer-irreversible");
    lastScreenshot = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect((await f.call("desktop_keys", { screen_id: screenId(), key: "cmd+q" })).isError).toBe(true);
    expect(f.calls.filter((c) => c.runtime === "geist" && c.argv[0] !== "get_app_state")).toHaveLength(1);
  });

  test("physical input is background by default and headed only on request, never falling back", async () => {
    const f = fixture();
    const clickCalls = () => f.calls.filter((c) => c.runtime === "geist" && c.argv[0] === "click");
    const freshScreen = async () => /screen_id (\S+):/.exec(f.said(await f.call("desktop_screenshot", { app: "TextEdit" })))![1]!;
    expect(f.said(await f.ownerCall("desktop_pointer", { screen_id: await freshScreen(), action: "click", x: 10, y: 20 }))).toBe("Pointer click delivered");
    expect(clickCalls().at(-1)!.args).toMatchObject({ app: "pid:10", background: true, x: 20, y: 40 });
    expect(clickCalls().at(-1)!.args).not.toHaveProperty("headed");
    expect(f.said(await f.ownerCall("desktop_keys", { screen_id: await freshScreen(), key: "Tab" }))).toBe("Key delivered");
    expect(f.calls.filter((c) => c.argv[0] === "press_key").at(-1)!.args).toMatchObject({ app: "pid:10", background: true, key: "Tab" });
    expect(f.calls.filter((c) => c.argv[0] === "press_key").at(-1)!.args).not.toHaveProperty("headed");

    expect(f.said(await f.ownerCall("desktop_pointer", { screen_id: await freshScreen(), action: "click", x: 10, y: 20, headed: true }))).toBe("Pointer click delivered");
    expect(clickCalls().at(-1)!.args).toMatchObject({ app: "pid:10", headed: true, x: 20, y: 40 });
    expect(clickCalls().at(-1)!.args).not.toHaveProperty("background");
    expect(f.said(await f.ownerCall("desktop_keys", { screen_id: await freshScreen(), key: "Tab", headed: true }))).toBe("Key delivered");
    expect(f.calls.filter((c) => c.argv[0] === "press_key").at(-1)!.args).toMatchObject({ app: "pid:10", headed: true, key: "Tab" });
    expect(f.calls.filter((c) => c.argv[0] === "press_key").at(-1)!.args).not.toHaveProperty("background");

    // A failed background action returns Geist's error unchanged; no headed retry happens.
    const before = clickCalls().length;
    f.state.geistError = { code: "SYNTHETIC_FOCUS_FAILED", message: "SkyLight refused the focus record" };
    const failed = await f.ownerCall("desktop_pointer", { screen_id: await freshScreen(), action: "click", x: 10, y: 20 });
    expect(f.said(failed)).toContain("SYNTHETIC_FOCUS_FAILED: SkyLight refused the focus record");
    expect(clickCalls()).toHaveLength(before + 1);
    expect(clickCalls().at(-1)!.args).not.toHaveProperty("headed");
  });

  test("dragging a shared-board item remains external and needs Rule of Two approval", async () => {
    const f = fixture();
    f.state.screenLabel = "Card A";
    const screenshot = await f.call("desktop_screenshot", { app: "TextEdit" });
    const screen_id = /screen_id (\S+):/.exec(f.said(screenshot))![1]!;
    const result = await f.call("desktop_pointer", { screen_id, action: "drag", x: 210, y: 160, to_x: 30, to_y: 40 }, "pi-desktop", "shared-board-drag");
    expect(result.isError).toBe(true);
    expect(f.calls.some((call) => call.argv[0] === "drag")).toBe(false);
    const effect = f.ledger.effectByCall(f.ghost.directConversationId, "shared-board-drag")!;
    const policy = f.ledger.setting<{ evaluation: { decision: string; decidedBy: string[] } } | null>(`policy:effect:${effect.id}`, null)!;
    expect(policy.evaluation.decision).toBe("owner");
    expect(policy.evaluation.decidedBy).toContain("rule-of-two");
  });

  test("physical drag cannot read from or write to an observed protected field", async () => {
    const f = fixture();
    f.state.protectedScreen = true;
    for (const points of [{ x: 60, y: 30, to_x: 10, to_y: 10 }, { x: 10, y: 10, to_x: 60, to_y: 30 }]) {
      const screenshot = await f.call("desktop_screenshot", { app: "TextEdit" });
      const screen_id = /screen_id (\S+):/.exec(f.said(screenshot))![1]!;
      const result = await f.call("desktop_pointer", { screen_id, action: "drag", ...points });
      expect(f.said(result)).toContain("Protected or password fields");
    }
    expect(f.calls.some((call) => call.argv[0] === "drag")).toBe(false);
  });

  test("approval uses the original retained ref, never a fresh lookalike", async () => {
    const f = fixture();
    await f.call("desktop_snapshot", { app: "TextEdit" });
    const args = { ref: "@sabc:e2", title: "보내기", reason: "Reviewed draft" };
    await f.call("desktop_propose", args, "pi-desktop", "approval");
    let decision = f.ledger.pendingDecisions()[0]!;
    expect(decision.detail).toContain("button: Send");
    f.state.tree = tree("Send", "sdef"); f.state.snapshotId = "sdef";
    await f.core.decisions.resolve(decision.id, { outcome: "approve" });
    expect(f.ledger.effect(decision.effectId!).state).toBe("done");
    expect(f.calls.filter((c) => c.argv[0] === "click").map((c) => c.argv.slice(0, 2))).toEqual([["click", "@sabc:e2"]]);
    expect(f.calls.filter((c) => c.argv[0] === "snapshot")).toHaveLength(1);
    await f.call("desktop_screenshot", { app: "TextEdit" }); // Original host refs are now invalidated.
    expect(f.said(await f.call("desktop_propose", args, "pi-desktop", "approval"))).toBe("Approved click performed");
    expect(f.said(await f.call("desktop_propose", { ...args, reason: "Changed" }, "pi-desktop", "approval"))).toContain("different input");

    await f.call("desktop_snapshot", { app: "TextEdit" });
    await f.call("desktop_propose", { ...args, ref: "@sdef:e2" });
    decision = f.ledger.pendingDecisions()[0]!;
    f.state.tree = tree("Send", "sghi"); f.state.snapshotId = "sghi";
    f.state.staleRefs.add("@sdef:e2");
    await f.core.decisions.resolve(decision.id, { outcome: "approve" });
    expect(f.ledger.effect(decision.effectId!).state).toBe("denied");
    expect(f.calls.filter((c) => c.argv[0] === "click")).toHaveLength(1);
  });

  test("queued revocation refuses delivery and records NoEffect, including approval", async () => {
    const f = fixture();
    await f.call("desktop_snapshot", { app: "TextEdit" });
    const revoke = () => f.ledger.tx(() => f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), hostExecution: false }));
    f.state.beforeDispatch = (runtime, command) => { if (runtime === "agent-desktop" && command === "click") revoke(); };
    expect(f.said(await f.ownerCall("desktop_click", { ref: "@sabc:e1" }, "pi-desktop", "revoked"))).toContain("PC 직접 실행");
    expect(f.ledger.effectByCall(f.ghost.directConversationId, "revoked")?.state).toBe("denied");
    expect(f.calls.some((c) => c.argv[0] === "click")).toBe(false);
    f.state.beforeDispatch = null;
    f.ledger.tx(() => f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), hostExecution: true }));
    await f.call("desktop_propose", { ref: "@sabc:e2", title: "Send", reason: "Reviewed" });
    const decision = f.ledger.pendingDecisions()[0]!;
    f.state.beforeDispatch = (runtime, command) => { if (runtime === "agent-desktop" && command === "click") revoke(); };
    await f.core.decisions.resolve(decision.id, { outcome: "approve" });
    expect(f.ledger.effect(decision.effectId!).state).toBe("denied");
    expect(f.calls.some((c) => c.argv[0] === "click")).toBe(false);
  });

  for (const revoked of ["scope", "deadline", "state"] as const) {
    test(`approval rechecks live Work ${revoked} before delivery`, async () => {
      const f = fixture();
      const work = f.core.works.createRoot({ ghostId: f.ghost.id, originConversationId: f.ghost.directConversationId, title: "Send document", brief: "Review then send" });
      await f.core.idle();
      const running = f.ledger.work(work.id);
      f.ledger.setPiConversationId(running.conversationId!, "pi-work");
      await f.call("desktop_snapshot", { app: "TextEdit" }, "pi-work");
      await f.call("desktop_propose", { ref: "@sabc:e2", title: "Send", reason: "Reviewed" }, "pi-work");
      const decision = f.ledger.pendingDecisions().find((d) => d.kind === "approve_effect")!;
      f.ledger.tx(() => {
        const current = f.ledger.work(work.id);
        if (revoked === "scope") f.ledger.putWork({ ...current, toolScope: ["desktop_snapshot"] });
        if (revoked === "deadline") f.ledger.putWork({ ...current, deadlineAt: Date.now() - 1 });
        if (revoked === "state") f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), state: "retired" });
      });
      await f.core.decisions.resolve(decision.id, { outcome: "approve" });
      expect(f.ledger.effect(decision.effectId!).state).toBe("denied");
      expect(f.calls.some((c) => c.argv[0] === "click")).toBe(false);
    });
  }

  test("a cancelled queued call never delivers input", async () => {
    const f = fixture();
    const controller = new AbortController();
    await f.call("desktop_snapshot", { app: "TextEdit" });
    f.state.beforeDispatch = (runtime, command) => { if (runtime === "agent-desktop" && command === "click") controller.abort(); };
    expect(f.said(await f.ownerCall("desktop_click", { ref: "@sabc:e1" }, "pi-desktop", "cancelled-click", controller.signal))).toContain("cancelled");
    expect(f.ledger.effectByCall(f.ghost.directConversationId, "cancelled-click")?.state).toBe("denied");
    expect(f.calls.some((c) => c.argv[0] === "click")).toBe(false);
  });

  test("approval refuses a restarted process even when its pid and window are reused", async () => {
    const f = fixture();
    await f.call("desktop_snapshot", { app: "TextEdit", window_id: "w-100" });
    await f.call("desktop_propose", { ref: "@sabc:e2", title: "Send", reason: "Reviewed" });
    const decision = f.ledger.pendingDecisions()[0]!;
    f.state.processInstance = "macos-proc-v1:later:2";
    await f.core.decisions.resolve(decision.id, { outcome: "approve" });
    expect(f.ledger.effect(decision.effectId!).state).toBe("denied");
    expect(f.calls.some((c) => c.argv[0] === "click")).toBe(false);
  });

  test("physical queued revocation cannot send input", async () => {
    const f = fixture();
    await f.focusBody();
    const shot = await f.call("desktop_screenshot", { app: "TextEdit" });
    const id = /screen_id (\S+):/.exec(f.said(shot))![1]!;
    f.state.beforeDispatch = (runtime, command) => {
      if (runtime === "geist" && command === "type_text") f.ledger.tx(() => f.ledger.putGhost({ ...f.ledger.ghost(f.ghost.id), hostExecution: false }));
    };
    expect(f.said(await f.ownerCall("desktop_keys", { screen_id: id, text: "Hello" }, "pi-desktop", "queued-keys"))).toContain("PC 직접 실행");
    expect(f.ledger.effectByCall(f.ghost.directConversationId, "queued-keys")?.state).toBe("denied");
    expect(f.calls.some((c) => c.argv[0] === "type_text")).toBe(false);
  });

  test("ambiguous app instances require a window and screenshots target its exact pid", async () => {
    const f = fixture();
    f.state.extraInstance = true;
    expect(f.said(await f.call("desktop_screenshot", { app: "TextEdit" }))).toContain("pass window_id");
    expect(f.calls.some((c) => c.argv[0] === "get_app_state")).toBe(false);
    const shot = await f.call("desktop_screenshot", { app: "TextEdit", window_id: "w-101" });
    const id = /screen_id (\S+):/.exec(f.said(shot))![1]!;
    expect(f.said(await f.ownerCall("desktop_pointer", { screen_id: id, action: "click", x: 10, y: 20 }))).toBe("Pointer click delivered");
    expect(f.calls.filter((c) => c.runtime === "geist").every((c) => c.args?.app === "pid:12")).toBe(true);
  });

  test("same snapshot IDs cannot overwrite another conversation's target guards", async () => {
    const f = fixture();
    await f.call("desktop_snapshot", { app: "TextEdit" });
    f.state.tree = tree("Save");
    await f.call("desktop_snapshot", { app: "TextEdit" }, "pi-other");
    expect(f.said(await f.call("desktop_click", { ref: "@sabc:e2" }))).toContain("desktop-click-irreversible");
    expect(f.said(await f.ownerCall("desktop_click", { ref: "@sabc:e2" }, "pi-other"))).toBe("Clicked");
    expect(f.calls.filter((c) => c.argv[0] === "click")).toHaveLength(1);
  });

  test("foreign or invalid input cannot consume a screen; settled calls replay after consumption", async () => {
    const f = fixture();
    const shot = await f.call("desktop_screenshot", { app: "TextEdit" });
    const id = /screen_id (\S+):/.exec(f.said(shot))![1]!;
    const args = { screen_id: id, action: "click", x: 10, y: 20 };
    expect(f.said(await f.call("desktop_pointer", args, "pi-other"))).toContain("used or expired");
    expect(f.said(await f.call("desktop_pointer", { ...args, to_x: 30 }))).toContain("Only drag");
    expect(f.said(await f.call("desktop_pointer", { ...args, x: 400 }))).toContain("outside the screenshot");
    expect(f.said(await f.ownerCall("desktop_pointer", args, "pi-desktop", "pointer"))).toBe("Pointer click delivered");
    expect(f.said(await f.call("desktop_pointer", args))).toContain("used or expired");
    expect(f.said(await f.call("desktop_pointer", args, "pi-desktop", "pointer"))).toBe("Pointer click delivered");
    expect(f.said(await f.call("desktop_pointer", { ...args, x: 11 }, "pi-desktop", "pointer"))).toContain("different input");
    expect(f.calls.filter((c) => c.runtime === "geist" && c.argv[0] === "click")).toHaveLength(1);
    await f.call("desktop_snapshot", { app: "TextEdit" });
    const fresh = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect(f.said(await f.call("desktop_click", { ref: "@sabc:e1" }))).toContain("fresh snapshot");
    await f.call("desktop_snapshot", { app: "TextEdit" });
    expect(f.said(await f.call("desktop_keys", { screen_id: /screen_id (\S+):/.exec(f.said(fresh))![1]!, key: "Tab" }))).toContain("used or expired");
  });

  test("only explicit focus may switch to a matching off-Space window, once", async () => {
    const f = fixture();
    f.state.windowVisible = false;
    const args = { app: "TextEdit", window_id: "w-100" };
    expect(f.said(await f.call("desktop_focus", { app: "TextEdit" }))).toContain("window_id");
    f.state.geistPid = 11;
    expect(f.said(await f.call("desktop_focus", args))).toContain("could not confirm");
    f.state.geistPid = 10;
    expect(f.said(await f.call("desktop_launch", { app: "TextEdit" }))).toContain("desktop_screenshot");
    expect(f.calls.some(c => c.argv[0] === "switch_space")).toBe(false);
    for (let i = 0; i < 2; i++) {
      expect(f.said(await f.call("desktop_focus", args, "pi-desktop", "switch-once"))).toContain("fresh snapshot");
    }
    expect(f.calls.filter(c => c.argv[0] === "switch_space").map(c => c.args)).toEqual([{ window_id: 100 }]);
    f.state.windowVisible = true; f.state.windowAccessible = false;
    expect(f.said(await f.call("desktop_focus", { app: "TextEdit", window_id: "w-100" }))).toContain("inaccessible");
    expect(f.said(await f.call("desktop_launch", { app: "TextEdit" }))).toContain("inaccessible");
    expect(f.calls.some((c) => c.argv[0] === "focus-window" || c.argv[0] === "launch")).toBe(false);
    f.state.windowAccessible = true;
    expect(f.said(await f.call("desktop_focus", { app: "TextEdit", window_id: "w-100" }))).toBe("Window focused");
  });

  test("a locked desktop stops discovery without an unlock or input attempt", async () => {
    const f = fixture();
    f.state.geistError = { code: "DESKTOP_LOCKED", message: "locked" };
    expect(f.said(await f.call("desktop_apps"))).toContain("DESKTOP_LOCKED");
    expect(f.calls.map(c => c.argv[0])).toEqual(["list_apps"]);
  });

  test("background input can stay on another Space; headed input cannot silently switch", async () => {
    const f = fixture();
    f.state.windowVisible = false;
    f.state.windowAccessible = false;
    const capture = await f.call("desktop_screenshot", { app: "TextEdit", window_id: "w-100" });
    const screen_id = /screen_id (\S+):/.exec(f.said(capture))![1]!;
    expect(f.said(await f.call("desktop_pointer", { screen_id, action: "click", x: 10, y: 10, headed: true }))).toContain("another Space");
    await f.ownerCall("desktop_pointer", { screen_id, action: "click", x: 10, y: 10 });
    expect(f.calls.filter(c => c.runtime === "geist").map(c => c.argv[0])).toEqual(["get_app_state", "click"]);
    expect(f.calls.at(-1)?.args?.background).toBe(true);
  });

  test("both keyboard paths refuse system shortcuts across aliases, token order and duplicate modifiers", async () => {
    const f = fixture();
    await f.focusBody();
    const shot = await f.call("desktop_screenshot", { app: "TextEdit" });
    const screen_id = /screen_id (\S+):/.exec(f.said(shot))![1]!;
    for (const keys of ["cmd+q", "shift+cmd+q", "cmd+alt+shift+q", "q+control+meta", "option+command+escape", "esc+alt+super", "cmd+shift+delete", "backspace+shift+meta", "CMD+CMD+Q"]) {
      expect((await f.call("desktop_press", { app: "TextEdit", keys })).isError).toBe(true);
      expect((await f.call("desktop_keys", { screen_id, key: keys })).isError).toBe(true);
    }
    expect(f.calls.some((c) => c.argv[0] === "press" || c.argv[0] === "press_key")).toBe(false);
    // Refused shortcuts must not consume the screen or block ordinary keyboard use.
    expect((await f.call("desktop_keys", { screen_id, key: "Tab" })).isError).not.toBe(true);
    expect((await f.ownerCall("desktop_press", { app: "TextEdit", keys: "cmd+s" })).isError).not.toBe(true);
    expect(f.calls.filter((c) => c.argv[0] === "press" || c.argv[0] === "press_key").map((c) => c.runtime === "geist" ? c.args?.key : c.argv[1])).toEqual(["Tab", "cmd+s"]);
  });

  test("a secure field without focus metadata blocks physical typing until a clean capture", async () => {
    const f = fixture();
    f.state.protectedScreen = true;
    const shot = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect((await f.call("desktop_keys", { screen_id: /screen_id (\S+):/.exec(f.said(shot))![1]!, text: "Do not enter" })).isError).toBe(true);
    expect(f.calls.some((c) => c.argv[0] === "type_text")).toBe(false);
    f.state.protectedScreen = false;
    await f.focusBody();
    const clean = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect((await f.ownerCall("desktop_keys", { screen_id: /screen_id (\S+):/.exec(f.said(clean))![1]!, text: "Draft" })).isError).not.toBe(true);
    expect(f.calls.filter((c) => c.argv[0] === "type_text")).toHaveLength(1);
  });

  test("a protected accessibility target blocks physical keys even when absent from the image tree", async () => {
    const f = fixture();
    f.state.tree.children[2] = { ...f.state.tree.children[2]!, role: "securetextfield", name: "Password" };
    await f.call("desktop_snapshot", { app: "TextEdit" });
    expect((await f.ownerCall("desktop_click", { ref: "@sabc:e3" })).isError).not.toBe(true);
    const shot = await f.call("desktop_screenshot", { app: "TextEdit" });
    expect((await f.call("desktop_keys", { screen_id: /screen_id (\S+):/.exec(f.said(shot))![1]!, key: "Tab" })).isError).toBe(true);
    expect(f.calls.some((c) => c.argv[0] === "press_key")).toBe(false);
  });

  test("protected values are not exposed or written, and text limits count UTF-8 bytes", async () => {
    const f = fixture();
    f.state.tree.children[2] = { ...f.state.tree.children[2]!, role: "securetextfield", name: "Password", value: "owner-secret" };
    const snapshot = f.said(await f.call("desktop_snapshot", { app: "TextEdit" }));
    expect(snapshot).toContain("[protected]");
    expect(snapshot).not.toContain("owner-secret");
    expect(f.said(await f.call("desktop_fill", { ref: "@sabc:e3", text: "not-a-password" }))).toContain("Protected");
    f.state.tree = tree();
    await f.call("desktop_snapshot", { app: "TextEdit" });
    expect(f.said(await f.call("desktop_type", { ref: "@sabc:e3", text: "한".repeat(4000) }))).toContain("10,000 bytes");
    expect(f.calls.some((c) => c.argv[0] === "set-value" || c.argv[0] === "type")).toBe(false);
  });

  test("config takes explicit absolute paths or turns PC control off", () => {
    const root = tempDir();
    const desktop = { control: "/a/Ghost Control.app", agentDesktop: "/a/agent-desktop", geist: "/a/geist" };
    writeFileSync(join(root, "config.json"), JSON.stringify({ desktop }));
    expect(loadConfig({}, root).desktop).toEqual(desktop);
    writeFileSync(join(root, "config.json"), JSON.stringify({ desktop: null }));
    expect(loadConfig({}, root).desktop).toBeNull();
    writeFileSync(join(root, "config.json"), JSON.stringify({ desktop: { ...desktop, geist: "relative/geist" } }));
    expect(() => loadConfig({}, root)).toThrow("absolute");
  });
});

const helperBuild = process.platform === "darwin" && process.arch === "arm64" && existsSync("/usr/bin/swiftc");

describe.skipIf(!helperBuild)("Ghost Control helper", () => {
  test("runs only its two runtimes, isolates their state and stops Geist with itself", async () => {
    const root = tempDir();
    const build = Bun.spawnSync([join(import.meta.dir, "../../ghost-control/build.sh"), root, "0.0.0-test"], { stderr: "pipe", env: { ...process.env, GHOST_CONTROL_BUNDLE_ID: "dev.projectoxi.ghost.control.test" } });
    expect(build.exitCode).toBe(0);
    const runtime = (name: string, body: string) => {
      const path = join(root, name);
      writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(join(root, `${name}.calls`))}\n${body}\n`);
      chmodSync(path, 0o700);
      return path;
    };
    const agentDesktop = runtime("agent-desktop", `
case "$1" in
  type) input=$(cat); printf '{"ok":true,"data":{"stdin":"%s","home":"%s","owner":"%s"}}' "$input" "$AGENT_DESKTOP_HOME" "$OWNER_SECRET";;
  hang) sleep 30;;
  leak) sleep 30 & printf '%s' "$!" > ${JSON.stringify(join(root, "descendant.pid"))}; exit 0;;
  *) printf '{"ok":false,"error":{"code":"STALE_REF","message":"gone","disposition":{"delivery":"not_delivered","retry":"safe"}}}';;
esac`);
    const geist = runtime("geist", `if [ "$1" = stop ]; then printf '{"status":"success"}'; exit 0; fi
printf '{"status":"error","data":null,"error":{"code":"RESULT_UNKNOWN","message":"maybe","uncertain":true}}'; exit 1`);
    const control = new GhostControl({ control: join(root, "Ghost Control.app"), agentDesktop, geist }, join(root, "state"));
    process.env.OWNER_SECRET = "owner-only";
    try {
      const typed = await control.agentDesktop(["type", "@s1:e1", "--stdin"], { stdin: "안녕" });
      expect(typed).toEqual({ ok: true, data: { stdin: "안녕", home: join(root, "state/agent-desktop"), owner: "" }, error: null, delivered: true });
      expect(await control.agentDesktop(["click", "@s1:e1"])).toMatchObject({ ok: false, delivered: false, error: { code: "STALE_REF" } });
      expect(await control.geist("click", { snapshot_id: "x" })).toMatchObject({ ok: false, delivered: true, error: { code: "RESULT_UNKNOWN" } });
      expect(await control.agentDesktop(["hang"], { timeoutMs: 300 })).toMatchObject({ ok: false, delivered: true, error: { code: "TIMEOUT" } });
      const started = performance.now();
      expect(await control.agentDesktop(["leak"], { timeoutMs: 300 })).toMatchObject({ ok: false, delivered: true, error: { code: "TIMEOUT" } });
      expect(performance.now() - started).toBeLessThan(3_000);
      expect((await control.status()).idleSeconds).toBeGreaterThanOrEqual(0);
      expect(readdirSync(join(root, "state/runtime")).filter((name) => name.startsWith("geist-"))).toHaveLength(1);
    } finally {
      delete process.env.OWNER_SECRET;
      await control.shutdown();
      const descendant = join(root, "descendant.pid");
      if (existsSync(descendant)) {
        try { process.kill(Number(readFileSync(descendant, "utf8")), "SIGTERM"); } catch { /* already exited */ }
      }
    }
    expect(readdirSync(join(root, "state/runtime"))).toEqual([]);
    expect(readFileSync(join(root, "geist.calls"), "utf8").trim().split("\n").at(-1)).toBe("stop --json");
  }, 60_000);
});
