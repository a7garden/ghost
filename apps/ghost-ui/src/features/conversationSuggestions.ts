export const conversationSuggestions = [
  '맡긴 일의 진행 상황과 막힌 부분을 알려줘.',
  '글을 붙여넣을게. 핵심을 유지하면서 문장을 다듬어줘.',
] as const;

/** A project token ends at the caret, not necessarily at the end of the draft. */
export function projectMentionQuery(text: string, caret = text.length): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(?:^|\s)#([^\s#]*)$/.exec(before);
  return match ? { start: caret - match[1].length - 1, end: caret, query: match[1].toLocaleLowerCase() } : null;
}
