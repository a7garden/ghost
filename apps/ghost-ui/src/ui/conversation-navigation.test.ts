import { describe, expect, it } from "vitest"
import { recallPrompt } from "./prompt-history"
import { matchRuns } from "./transcript-find"
import { scrollFadeLengths } from "./scroll-fade"

describe("scroll edge fades", () => {
  it("preserves the first and last line, including during rubber-band overscroll", () => {
    expect(scrollFadeLengths(0, 0)).toEqual({ top: 0, bottom: 0 })
    expect(scrollFadeLengths(-8, 350)).toEqual({ top: 0, bottom: 64 })
    expect(scrollFadeLengths(359, 350)).toEqual({ top: 28, bottom: 0 })
  })

  it("fades both edges in the middle and tapers off even inside the follow threshold", () => {
    expect(scrollFadeLengths(80, 350)).toEqual({ top: 28, bottom: 64 })
    expect(scrollFadeLengths(342, 350)).toEqual({ top: 28, bottom: 8 })
    expect(scrollFadeLengths(349.75, 350)).toEqual({ top: 28, bottom: 0 })
  })
})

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
