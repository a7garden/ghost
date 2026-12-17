import { Database } from "bun:sqlite";
import { accessSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { GHOST_TOOLS, matchesToolPatterns } from "@ghost/contract";
import type { Config } from "./config.ts";
import { PI_TOOLS } from "./coding/tools.ts";
import { failureKind, recovery, type FailureKind } from "./core/tool-failure.ts";
import { SEATBELT_EXEC } from "./sandbox/seatbelt.ts";

const names = new Set<string>([...GHOST_TOOLS, ...PI_TOOLS]);
type Source = "host" | "coding";
type Row = {
  source: Source; tool: string; calls: number; failed: number; repeated: number;
  failures: Partial<Record<FailureKind, number>>;
};

const entryLimit = 30000;
const sessionLimit = 32;
const tailLimit = 4 * 1024 * 1024;

function executable(path: string): boolean {
  try { accessSync(path, constants.X_OK); return statSync(path).isFile(); }
  catch { return false; }
}

function configuredGrants(root: string) {
  const path = join(root, "ledger.db");
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return null;
    const db = new Database(path, { readonly: true });
    try {
      const row = db.query<{ tools: string; host_execution: number }, []>(
        "SELECT tools, host_execution FROM ghosts WHERE is_default = 1 AND state = 'active' AND deleted_at IS NULL"
      ).get();
      if (!row) return null;
      const patterns = JSON.parse(row.tools);
      if (!Array.isArray(patterns) || !patterns.every(item => typeof item === "string")) return null;
      // A configured grant is not authority to execute in a particular conversation or Work.
      return { hostExecution: !!row.host_execution, enabled: GHOST_TOOLS.filter(name => matchesToolPatterns(patterns, name)) };
    } finally { db.close(); }
  } catch { return null; }
}

export function toolChecks(config: Pick<Config, "root" | "mac">) {
  const roots = config.mac?.roots ?? [];
  return {
    configuredGrants: configuredGrants(config.root),
    bash: executable("/bin/bash"), grep: executable("/usr/bin/grep"),
    isolatedShell: process.platform === "darwin" && executable(SEATBELT_EXEC),
    configuredProjectRoots: roots.length,
    unreadableProjectRoots: roots.filter(root => {
      try { accessSync(root, constants.R_OK | constants.X_OK); return !statSync(root).isDirectory(); }
      catch { return true; }
    }).length,
  };
}

/** Local CLI only. No Host startup, provider calls, plugin loading, effects or new telemetry store. */
export function toolHealth(config: Pick<Config, "root" | "mac">, days = 7, now = Date.now()) {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("--days must be an integer from 1 to 90");
  const since = now - days * 86400000;
  const rows = new Map<string, Row>();
  const previous = new Map<string, FailureKind>();
  const coverage = { host: "missing", hostCapped: false, codingSessions: 0, codingCapped: false, skipped: 0 };
  function record(source: Source, session: string, name: unknown, timestamp: unknown, error: unknown, message: unknown) {
    if (typeof timestamp !== "number" || timestamp < since || timestamp > now) return;
    if (typeof name !== "string" || typeof error !== "boolean") { coverage.skipped++; return; }
    const tool = names.has(name) ? name : "extension";
    const key = source + ":" + tool;
    const row = rows.get(key) ?? { source, tool, calls: 0, failed: 0, repeated: 0, failures: {} } as Row;
    rows.set(key, row);
    row.calls++;
    const series = source + ":" + session + ":" + name;
    if (!error) { previous.delete(series); return; }
    const kind = failureKind(typeof message === "string" ? message : "");
    row.failed++;
    row.failures[kind] = (row.failures[kind] ?? 0) + 1;
    if (previous.get(series) === kind) row.repeated++;
    previous.set(series, kind);
  }

  const path = join(config.root, "pi.db");
  if (existsSync(path)) {
    try {
      if (!lstatSync(path).isFile()) throw new Error();
      const db = new Database(path, { readonly: true });
      try {
        db.exec("PRAGMA query_only=ON");
        const older = db.query("SELECT id FROM entries ORDER BY id DESC LIMIT 1 OFFSET ?").get(entryLimit) as { id: number } | null;
        coverage.hostCapped = !!older;
        // Keep prompts, images and full outputs inside SQLite.
        const query = db.query<{ session: string; tool: string; at: number; failed: number; text: string }, [number]>(`
          SELECT CAST(e.conversation_id AS TEXT) session, m.value->>'toolName' tool, m.value->>'timestamp' at,
            m.value->>'isError' failed, substr(m.value->>'$.content[0].text', 1, 2048) text
          FROM entries e, json_each(e.record, '$.model') m
          WHERE e.id > ? AND m.value->>'role' = 'toolResult' ORDER BY e.id ASC`);
        for (const item of query.iterate(older?.id ?? 0)) {
          record("host", item.session, item.tool, item.at, item.failed === 1 ? true : item.failed === 0 ? false : null, item.text);
        }
        coverage.host = "ok";
      } finally { db.close(); }
    } catch { coverage.host = "unreadable"; }
  }

  const sessions = join(config.root, "coding-sessions");
  if (existsSync(sessions) && lstatSync(sessions).isDirectory()) {
    const files = readdirSync(sessions, { withFileTypes: true }).flatMap(entry => {
      if (!entry.isDirectory() || !entry.name.startsWith("coding-")) return [];
      const path = join(sessions, entry.name, "session.jsonl");
      const info = lstatSync(path, { throwIfNoEntry: false });
      return info?.isFile() && info.mtimeMs >= since ? [{ path, at: info.mtimeMs }] : [];
    }).sort((a, b) => b.at - a.at);
    coverage.codingCapped = files.length > sessionLimit;
    for (const file of files.slice(0, sessionLimit)) {
      try {
        const fd = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const size = fstatSync(fd).size;
          const buffer = Buffer.alloc(Math.min(size, tailLimit));
          const start = size - buffer.length;
          const bytes = readSync(fd, buffer, 0, buffer.length, start);
          const lines = buffer.toString("utf8", 0, bytes).split("\n");
          if (start) { lines.shift(); coverage.codingCapped = true; }
          coverage.codingSessions++;
          for (const line of lines) {
            if (!line) continue;
            try {
              const m = JSON.parse(line)?.message;
              if (m?.role === "toolResult") record("coding", file.path, m.toolName, m.timestamp, m.isError, m.content?.[0]?.text);
            } catch { coverage.skipped++; }
          }
        } finally { closeSync(fd); }
      } catch { coverage.skipped++; }
    }
  }
  const checks = toolChecks(config);
  const tools = [...rows.values()].sort((a, b) => b.failed - a.failed || b.calls - a.calls).map(row => {
    const top = (Object.keys(row.failures) as FailureKind[]).sort((a, b) => row.failures[b]! - row.failures[a]!)[0];
    return { ...row, successPercent: Math.round(1000 * (row.calls - row.failed) / row.calls) / 10,
      advice: top ? recovery[top] : null };
  });
  return { since, until: now, coverage, checks, tools };
}
