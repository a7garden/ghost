import { StringDecoder } from "node:string_decoder";

// Retain a bounded tail and a few diagnostic lines even when the failure is in the middle.
// Matching text is not proof of success or failure. Never put output in the ledger.
export class JobLog {
  private decoder = new StringDecoder("utf8");
  private partial = "";
  private tail = "";
  private samples: string[] = [];
  private truncated = false;
  private summaries = 0;

  append(chunk?: Buffer) {
    const text = chunk ? this.decoder.write(chunk) : this.decoder.end();
    this.tail += text;
    if (this.tail.length > 12000) { this.truncated = true; this.tail = this.tail.slice(-12000); }

    const lines = (this.partial + text).split(/\r?\n/);
    this.partial = chunk ? lines.pop()!.slice(-1000) : "";
    for (const line of lines) {
      if (/^Ran \d+ tests? (?:in |across )/.test(line)) this.summaries++;
      if (this.samples.length >= 4) continue;
      const match = /\b(?:error|fail(?:ed|ure)?|exception|traceback|assertionerror|fatal)\b|오류|실패/i.exec(line);
      if (!match || /^\s*0 (?:fail|errors?)\b/i.test(line)) continue;
      const from = Math.max(0, match.index - 120);
      this.samples.push(line.slice(from, from + 400));
    }
  }

  // Only a single, complete unittest or Bun footer qualifies. Do not infer counts from arbitrary log matches.
  verify(minTests: number, maxSkips?: number) {
    const text = this.tail.replaceAll("\r\n", "\n").trimEnd();
    const python = /(?:^|\n)Ran (\d{1,9}) tests? in [\d.]+s\n\nOK(?: \(skipped=(\d{1,9})\))?$/.exec(text);
    const bun = /(?:^|\n) *(\d{1,9}) pass\n(?: *(\d{1,9}) skip\n)? *0 fail\n(?: *\d+ expect\(\) calls?\n)?Ran (\d{1,9}) tests? across \d+ files?\. \[[^\n]+\]$/.exec(text);
    const problems: string[] = [];
    const limits = { minTests, maxSkips };
    if (this.summaries !== 1 || (!python && !bun)) return { ...limits, problems: ["unrecognized_summary"] };
    const skipped = Number(python?.[2] ?? bun?.[2] ?? 0);
    const ran = Number(python?.[1] ?? bun?.[3]);
    const executed = ran - skipped;
    if (executed < 0 || (bun && Number(bun[1]) !== executed)) problems.push("inconsistent_counts");
    if (executed < minTests) problems.push("insufficient_tests");
    if (maxSkips !== undefined && skipped > maxSkips) problems.push("too_many_skips");
    return { ...limits, ran, skipped, executed, problems };
  }

  view() {
    return { truncated: this.truncated, untrustedLog: this.tail,
      ...(this.truncated ? { untrustedSamples: this.samples.filter(line => !this.tail.includes(line)) } : {}) };
  }
}
