import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { invalid } from "../core/errors.ts";

const labels = Type.Array(Type.String({ minLength: 1, maxLength: 256 }), { minItems: 1, maxItems: 128 });
export const readPlanSchema = Type.Object({
  steps: Type.Array(Type.Object({
    all: Type.Optional(labels),
    any: Type.Optional(labels),
  }, { additionalProperties: false }), { minItems: 1, maxItems: 128 }),
  stop_on: Type.Optional(labels),
  confirm_ms: Type.Optional(Type.Integer({ minimum: 0, maximum: 2000 })),
  timeout_ms: Type.Optional(Type.Integer({ minimum: 100, maximum: 12000 })),
}, {
  additionalProperties: false,
  description: "Instead of ref/checks/wait_for_text: watch ordered visible text on one page. Each step needs all and/or any literal substrings. After step 1 require a new match, not a pre-existing one. stop_on wins; confirm_ms rechecks the final match. 128 terms total, default 5s. Results use 1-based indexes. Timeout is inconclusive.",
});
export type ReadPlan = Static<typeof readPlanSchema>;
export interface PlanResult {
  status: "matched" | "stopped" | "timeout";
  completed: number;
  /** One-based index of the first matching any alternative for each branching step. */
  choices?: Record<number, number>;
  stop?: number;
}
export interface ReadPlanRequest {
  origin: string;
  signal?: AbortSignal;
  authorize(): void;
  program: ReturnType<typeof compileReadPlan>;
}
export interface TextWatch {
  origin: string;
  signal: AbortSignal;
  authorize(): void;
  sample(body: string): PlanResult | { wait: number };
}

/** A bounded, one-use state machine. Match only Host-redacted text; never retain
 * samples or send conditions, selectors or code to the document. */
export function compileReadPlan(plan: ReadPlan) {
  if (!Check(readPlanSchema, plan)) throw invalid("Invalid browser read plan");
  const stop = plan.stop_on ?? [];
  let count = stop.length;
  const steps = plan.steps.map(({ all = [], any = [] }) => {
    if (!all.length && !any.length) throw invalid("Each step needs all or any text");
    count += all.length + any.length;
    return (body: string) => {
      if (!all.every(label => body.includes(label))) return -1;
      if (!any.length) return 0;
      const index = any.findIndex(label => body.includes(label));
      return index === -1 ? -1 : index + 1;
    };
  });
  if (count > 128) throw invalid("Use at most 128 terms in a browser read plan");

  const confirm = plan.confirm_ms ?? 0, timeout = plan.timeout_ms ?? 5000;
  if (confirm >= timeout) throw invalid("Confirmation must fit inside the read timeout");
  return (start: number) => {
    let completed = 0, armed = true, candidate = -1, since = 0;
    const choices: Record<number, number> = {};
    const result = (status: PlanResult["status"]): PlanResult =>
      ({ status, completed, ...(Object.keys(choices).length ? { choices: { ...choices } } : {}) });
    const deadline = start + timeout;
    return (body: string, now: number): PlanResult | { wait: number } => {
      if (now >= deadline) return result("timeout");
      const blocked = stop.findIndex(label => body.includes(label));
      if (blocked >= 0) return { ...result("stopped"), stop: blocked + 1 };
      const choice = steps[completed]!(body);
      if (choice === -1) {
        armed = true;
        candidate = -1;
      } else if (armed) {
        if (completed === steps.length - 1 && confirm > 0) {
          if (candidate !== choice) { candidate = choice; since = now; }
          const remaining = since + confirm - now;
          if (remaining > 0) return { wait: Math.min(remaining, deadline - now) };
        }
        completed++;
        if (choice > 0) choices[completed] = choice;
        if (completed === steps.length) return result("matched");
        // Already-visible success banners cannot prove a later transition.
        armed = steps[completed]!(body) === -1;
      }
      return { wait: deadline - now };
    };
  };
}
