/** A traversal starts only with a blank draft. Keep its list stable if more turns
 * arrive or an older page loads; edits immediately return control to the editor. */
export interface Recall {
  prompts: string[]
  index: number
}

export function recallPrompt(previous: Recall | null, value: string, direction: "ArrowUp" | "ArrowDown", history: () => string[]): Recall | null {
  if (!value) {
    if (direction === "ArrowDown") return null
    const prompts = history().filter(text => text.trim())
    return prompts.length ? { prompts, index: prompts.length - 1 } : null
  }
  if (!previous || previous.prompts[previous.index] !== value) return null
  const index = previous.index + (direction === "ArrowUp" ? -1 : 1)
  return { prompts: previous.prompts, index: Math.max(0, index) }
}
