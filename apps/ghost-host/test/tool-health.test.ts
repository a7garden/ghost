import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolHealth } from "../src/tool-health.ts";
import { failureKind } from "../src/core/tool-failure.ts";

test("diagnostics count per conversation and source, reset streaks on success and omit private data", () => {
  const root = mkdtempSync(join(tmpdir(), "ghost-health-"));
  try {
    expect(toolHealth({ root }).coverage.host).toBe("missing");
    expect(readdirSync(root)).toEqual([]);
    const now = Date.now();
    const result = (text: string, isError = true, timestamp = now, toolName = "work_inspect") =>
      ({ role: "toolResult", toolName, content: [{ type: "text", text: text + " private-value" }], timestamp, isError });
    const db = new Database(join(root, "pi.db"));
    try {
      db.exec("CREATE TABLE entries(id INTEGER PRIMARY KEY, conversation_id INTEGER, record TEXT)");
      const insert = (id: number, ...model: unknown[]) => db.run("INSERT INTO entries(conversation_id,record) VALUES (?,?)", [id, JSON.stringify({ model })]);
      insert(1, result("timeout", true, now - 8 * 86400000), { role: "assistant", content: "private-value" });
      insert(1, result("Work 1 not found"), result("Work 2 not found"));
      insert(2, result("Work 1 not found"));
      insert(1, result("ok", false), result("not found"));
      insert(1, result("permission denied", true, now, "mcp.private-value"));
    } finally { db.close(); }
    const ledger = new Database(join(root, "ledger.db"));
    ledger.exec("CREATE TABLE ghosts(is_default INTEGER,state TEXT,deleted_at INTEGER,tools TEXT,host_execution INTEGER)");
    ledger.run("INSERT INTO ghosts VALUES(1,'active',NULL,?,0)", [JSON.stringify(["work_inspect", "mcp.private-value"])]);
    ledger.close();
    const session = join(root, "coding-sessions", "coding-private-value");
    mkdirSync(session, { recursive: true });
    writeFileSync(join(session, "session.jsonl"), JSON.stringify({ message: result("timed out", true, now, "bash") }) + "\n{");
    const report = toolHealth({ root }, 7, now);
    expect(report.coverage).toMatchObject({ host: "ok", codingSessions: 1, skipped: 1 });
    expect(report.checks.configuredGrants).toEqual({ hostExecution: false, enabled: ["work_inspect"] });
    expect(report.tools[0]).toMatchObject({ source: "host", tool: "work_inspect", calls: 5, failed: 4, repeated: 1, failures: { missing: 4 }, successPercent: 20 });
    expect(report.tools.find(row => row.source === "coding")).toMatchObject({ tool: "bash", failures: { timeout: 1 } });
    expect(JSON.stringify(report)).not.toContain("private-value");
    expect(toolHealth({ root }, 7, now)).toEqual(report);
    expect(() => toolHealth({ root }, 0)).toThrow("--days");
    expect(failureKind("Timed out; outcome unknown")).toBe("uncertain");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
