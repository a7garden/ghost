import { digestOf as fingerprint } from "../core/ids.ts";
import { parseSessionEntries, type SessionEntry, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { JobReceipt } from "./jobs.ts";
import { readRegular } from "./workspace.ts";
import type { Usage } from "@earendil-works/pi-ai";

// A read must not create a session, rebuild previews or append interruption notices.
export function storedEntries(path: string): SessionEntry[] {
  try {
    return parseSessionEntries(readRegular(path, 64 * 1024 * 1024).toString("utf8")).filter(entry => entry.type !== "session");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function largeResult(texts: string[]) {
  let count = 0;
  for (const text of texts) {
    for (const _char of text) if (++count >= 20_000) return true;
  }
  return false;
}

// Fingerprints live only for this scan. Never return commands, paths, tool output or their hashes.
export function codingStats(entries: readonly SessionEntry[]) {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const stats = { userMessages: 0, assistantMessages: 0, toolCalls: 0, toolResults: 0, toolErrors: 0, compactions: 0,
    tokens, cost: 0, modelMs: 0, toolMs: 0, missingDuration: 0, waitCalls: 0, waitMs: 0, checkCalls: 0,
    automaticJoins: 0, joinMs: 0, nestedCalls: 0, partialBatches: 0, repeatedDirect: 0, sameText: 0, changedText: 0, largeResults: 0, failureHints: 0 };
  const usage = (value?: Usage) => {
    if (!value) return;
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) tokens[key] += value[key];
    stats.cost += value.cost.total;
  };
  const pending = new Map<string, { name: string; key?: string; action?: unknown }>();
  const previous = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type === "usage" || entry.type === "branch_summary" || entry.type === "compaction") usage(entry.usage);
    if (entry.type === "custom_message" && entry.customType === "ghost:failure-hint") stats.failureHints++;
    if (entry.type === "custom_message" && entry.customType === "ghost:job-results") {
      stats.automaticJoins++;
      const ms = (entry.details as { joinMs?: number } | undefined)?.joinMs;
      if (ms !== undefined && Number.isSafeInteger(ms) && ms >= 0) stats.joinMs += ms;
    }
    if (entry.type === "compaction" || (entry.type === "message" && entry.message.role === "user")) {
      pending.clear(); previous.clear();
      if (entry.type === "compaction") stats.compactions++; else stats.userMessages++;
    }
    if (entry.type !== "message") continue;
    const m = entry.message;
    if (m.role !== "assistant" && m.role !== "toolResult") continue;
    usage(m.usage);
    const ms = m.durationMs;
    const known = ms !== undefined && Number.isFinite(ms) && ms >= 0;
    if (!known) stats.missingDuration++;
    const duration = known ? Math.round(ms) : 0;
    if (m.role === "assistant") {
      stats.assistantMessages++;
      stats.modelMs += duration;
      for (const call of m.content) {
        if (call.type !== "toolCall") continue;
        stats.toolCalls++;
        const key = call.name === "read" || call.name === "bash" ? fingerprint([call.name, call.arguments]) : undefined;
        pending.set(call.id, { name: call.name, key, action: call.name === "coding_job" ? call.arguments.action : undefined });
      }
      continue;
    }
    stats.toolResults++;
    stats.toolMs += duration;
    if (m.isError) stats.toolErrors++;
    if (m.nestedCalls) {
      stats.nestedCalls += m.nestedCalls.calls.length;
      if (!m.nestedCalls.complete) stats.partialBatches++;
    }
    const texts = m.content.flatMap(block => block.type === "text" ? [block.text] : []);
    if (largeResult(texts)) stats.largeResults++;
    const call = pending.get(m.toolCallId);
    pending.delete(m.toolCallId);
    if (!call || call.name !== m.toolName) continue;
    if (call.action === "wait" || call.action === "ready") { stats.waitCalls++; stats.waitMs += duration; }
    if (call.action === "status" || call.action === "list") stats.checkCalls++;
    if (!call.key) continue;
    if (m.isError || !texts.length || texts.length !== m.content.length) { previous.delete(call.key); continue; }
    const digest = fingerprint(texts);
    const prior = previous.get(call.key);
    if (prior) {
      stats.repeatedDirect++;
      if (prior === digest) stats.sameText++; else stats.changedText++;
    }
    previous.set(call.key, digest);
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  return stats;
}

export function statsNotice(s: ReturnType<typeof codingStats> & { jobs: JobReceipt[] }) {
  const t = s.tokens;
  const outcomes = { passed: "성공", failed: "실패", timeout: "시간 초과", cancelled: "취소", interrupted: "결과 불명", running: "실행 중" };
  const jobs = s.jobs.map(job => `${job.turn}턴 ${outcomes[job.status]}${job.exitCode === null ? "" : `(종료 ${job.exitCode})`}`);
  return [
    `세션 기록 · 모델 응답 ${s.assistantMessages}회 · 도구 결과 ${s.toolResults}건(오류 ${s.toolErrors}건) · 압축 ${s.compactions}회`,
    `토큰 ${t.total} · 입력 ${t.input} · 출력 ${t.output} · 캐시 읽기 ${t.cacheRead} / 쓰기 ${t.cacheWrite}`,
    `누적 시간 · 모델 ${s.modelMs}ms · 도구 ${s.toolMs}ms(작업 대기 ${s.waitMs}ms 포함) · 시간 미기록 ${s.missingDuration}건`,
    `백그라운드 대기 ${s.waitCalls}회 · 상태 조회 ${s.checkCalls}회 · 자동 합류 ${s.automaticJoins}회(${s.joinMs}ms)`,
    ...(jobs.length ? [`최근 명령 · ${jobs.join(", ")}`] : []),
    `같은 요청 내 read·bash 반복 ${s.repeatedDirect}회(결과 동일 ${s.sameText}회, 변경 ${s.changedText}회) · 2만 자 이상 결과 ${s.largeResults}건`,
  ].join("\n");
}

/** A hint, never a retry or a reason to skip verification. Only consecutive, single direct bash failures count. */
export const failureHint: ExtensionFactory = pi => {
  let last = "", streak = 0, warned = false;
  pi.on("agent_start", () => { last = ""; streak = 0; warned = false; });
  pi.on("turn_end", event => {
    if (warned) return;
    if (event.message.role !== "assistant") { last = ""; streak = 0; return; }
    const result = event.toolResults[0];
    const call = event.message.content.find(block => block.type === "toolCall" && block.id === result?.toolCallId);
    const key = event.outcome === "completed" && event.toolResults.length === 1 && result?.isError && result.toolName === "bash"
      && call?.type === "toolCall" && call.name === "bash" ? fingerprint([call.arguments, result.content]) : "";
    streak = key && key === last ? streak + 1 : key ? 1 : 0;
    last = key;
    if (streak < 3) return;
    warned = true;
    return { entries: [...event.entries, { type: "custom_message", customType: "ghost:failure-hint", display: false,
      content: "The same bash call failed three times with identical output. Inspect the cause or change the approach before retrying. Keep all required verification." }] };
  });
};
