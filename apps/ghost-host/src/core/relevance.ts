export function naturalWords(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
export function bigrams(word: string): string[] {
  const result: string[] = [];
  for (const run of word.match(/[가-힣]+/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i++) result.push(run.slice(i, i + 2));
  }
  return result;
}
/** A long Korean word needs substantial overlap; one incidental bigram is not evidence. */
export function relevance(query: string[], text: string): number {
  const words = new Set(naturalWords(text));
  const pairs = new Set([...words].flatMap(bigrams));
  let score = 0;
  for (const word of query) {
    if (words.has(word)) { score += 4; continue; }
    const grams = [...new Set(bigrams(word))];
    if (!grams.length) continue;
    const matches = grams.filter(pair => pairs.has(pair)).length;
    const minimum = grams.length === 1 ? 1 : Math.max(2, Math.ceil(grams.length * 0.6));
    if (matches >= minimum) score += matches / grams.length;
  }
  return score;
}

/** Rank evidence, not permissions. Preserve stable recency order for ties. */
export function relevant<T>(rows: T[], terms: string[], describe: (row: T) => string, limit: number): T[] {
  if (!terms.length || rows.length <= limit) return rows.slice(0, limit);
  return rows.map(row => ({ row, score: relevance(terms, describe(row)) }))
    .sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.row);
}
