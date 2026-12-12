import { describe, expect, it } from "vitest"
import { recallPrompt } from "./prompt-history"
import { matchRuns } from "./transcript-find"

describe("transcript find", () => {
  it("matches literal text across inline markup with DOM offsets", () => {
    expect([...matchRuns(["앞 ", "foo.", "[1]", " 뒤"], "Foo.[1]")]).toEqual([
      { from: { index: 1, offset: 0 }, to: { index: 2, offset: 3 } },
    ])
    expect([...matchRuns(["fooX1"], "foo.[1]")]).toEqual([])
  })

  it("keeps offsets through surrogate pairs and case folds, including empty runs", () => {
    expect([...matchRuns(["İ👻대", "", "화 대화"], "대화")]).toEqual([
      { from: { index: 0, offset: 3 }, to: { index: 2, offset: 1 } },
      { from: { index: 2, offset: 2 }, to: { index: 2, offset: 4 } },
    ])
    expect([...matchRuns(["hello"], "")]).toEqual([])
  })
})

describe("owner prompt recall", () => {
  it("does not enter history from a draft, or from empty and attachment-only history", () => {
    expect(recallPrompt(null, "아직 작성 중", "ArrowUp", () => ["지난 요청"])).toBeNull()
    expect(recallPrompt(null, "", "ArrowDown", () => ["지난 요청"])).toBeNull()
    expect(recallPrompt(null, "", "ArrowUp", () => ["", "  "])).toBeNull()
  })

  it("keeps a stable traversal, leaves edited text alone, and returns to blank", () => {
    const history = () => ["첫째\n줄", "둘째"]
    const updated = () => ["새 요청"]
    const last = recallPrompt(null, "", "ArrowUp", history)!
    const prior = recallPrompt(last, "둘째", "ArrowUp", updated)!
    expect(prior.prompts[prior.index]).toBe("첫째\n줄")
    expect(recallPrompt(prior, "첫째\n줄", "ArrowUp", updated)).toEqual(prior)
    expect(recallPrompt(prior, "첫째\n줄", "ArrowDown", updated)).toEqual(last)
    expect(recallPrompt(last, "수정한 둘째", "ArrowDown", updated)).toBeNull()
    const blank = recallPrompt(last, "둘째", "ArrowDown", updated)!
    expect(blank.prompts[blank.index]).toBeUndefined()
  })
})
