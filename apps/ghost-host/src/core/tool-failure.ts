/** Only fixed labels and advice leave this module. Never derive instructions from tool output. */
export const recovery = {
  uncertain: "Check the recorded outcome before taking any further action. Never replay a possibly applied change.",
  permission: "Check the current scope and grants. Do not retry the same request or bypass the restriction.",
  missing: "List the available paths or IDs first. Use an exact existing reference.",
  input: "Check the tool schema, required fields and argument types before making a corrected call.",
  timeout: "Inspect progress and partial effects before deciding what to do. Do not repeat the command blindly.",
  unavailable: "Check service or connection status. If unavailable, report the blocker.",
  cancelled: "The call was cancelled. Do not resume without a current request.",
  other: "Inspect the failure before continuing.",
};
export type FailureKind = keyof typeof recovery;

export function failureKind(message: string): FailureKind {
  const s = message.slice(0, 2048);
  if (/unknown outcome|outcome (?:may be )?unknown|uncertain|may have (?:already |partially )?(?:run|applied|completed)|reconcil/i.test(s)) return "uncertain";
  if (/permission denied|not permitted|forbidden|outside (?:allowed|this|the)|not enabled|not attached|revoked|state is private|private home|unavailable in this execution|not allowed|refused|must stay inside|EACCES|EPERM/i.test(s)) return "permission";
  if (/timed? out|timeout|deadline|시간 초과/i.test(s)) return "timeout";
  if (/no matching work|not found|ENOENT|no such file|does not exist|no file at|찾을 수 없/i.test(s)) return "missing";
  if (/validation failed|invalid argument|is required|must be|BAD_INPUT|multiple works|invalid input/i.test(s)) return "input";
  if (/cancelled|canceled|aborted/i.test(s)) return "cancelled";
  if (/unavailable|ECONN|ENOTFOUND|network error|rate limit|\b429\b/i.test(s)) return "unavailable";
  return "other";
}
