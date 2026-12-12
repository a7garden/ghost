import * as React from "react"
import { ChevronDown, ChevronUp, Search, X } from "lucide-react"

/** Search rendered text, not markup, hidden evidence, or the contents of controls.
 * Group inline runs so a phrase can cross a link, bold span or streamed word. */
function textBlocks(content: HTMLElement) {
  const blocks: Text[][] = []
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  let previous: Element | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest('[hidden], [aria-hidden="true"], .sr-only, .ghost-conversation-message__actions, textarea, select, script, style')) continue
    if (parent.closest("details:not([open]) > :not(summary)")) continue
    if (parent.checkVisibility ? !parent.checkVisibility({ visibilityProperty: true }) : !parent.getClientRects().length) continue
    const block = parent.closest("p, li, pre, td, th, div, summary, h1, h2, h3, h4, h5, h6, article, button") ?? parent
    if (block !== previous) blocks.push([])
    blocks[blocks.length - 1].push(node as Text)
    previous = block
  }
  return blocks
}

/** Literal matches in DOM (UTF-16) offsets, without lowercasing changing the lengths. */
export function* matchRuns(runs: string[], query: string) {
  if (!query) return
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu")
  let index = 0
  let offset = 0
  function point(at: number, end: boolean) {
    while (index + 1 < runs.length && (at > offset + runs[index].length || (!end && at === offset + runs[index].length))) {
      offset += runs[index++].length
    }
    return { index, offset: at - offset }
  }
  for (const match of runs.join("").matchAll(pattern)) {
    yield { from: point(match.index, false), to: point(match.index + match[0].length, true) }
  }
}

interface Hit { start: Text; from: number; end: Text; to: number }

function findHits(content: HTMLElement, query: string) {
  const hits: Hit[] = []
  if (!query) return hits
  for (const nodes of textBlocks(content)) {
    for (const { from, to } of matchRuns(nodes.map(node => node.data), query)) {
      hits.push({ start: nodes[from.index], from: from.offset, end: nodes[to.index], to: to.offset })
    }
  }
  return hits
}

function mark(hit: Hit) {
  const range = document.createRange()
  range.setStart(hit.start, hit.from)
  range.setEnd(hit.end, hit.to)
  const parent = hit.start.parentElement!
  if (!CSS.highlights) {
    parent.dataset.findHit = ""
    return { range, clear: () => { delete parent.dataset.findHit } }
  }
  // The registry belongs to the window. Remove only this pane's range.
  const active = CSS.highlights.get("ghost-find") ?? new Highlight()
  active.add(range)
  CSS.highlights.set("ghost-find", active)
  return { range, clear: () => { active.delete(range) } }
}

export function TranscriptFind({ contentRef, inputRef, reveal, moveByPrompt, close }: {
  contentRef: React.RefObject<HTMLDivElement | null>
  inputRef: React.RefObject<HTMLInputElement | null>
  reveal(range: Range): void
  moveByPrompt(direction: -1 | 1): void
  close(): void
}) {
  const [query, setQuery] = React.useState("")
  const [position, setPosition] = React.useState({ current: 0, total: 0 })
  const current = React.useRef<Hit | undefined>(undefined)
  const clear = React.useRef<(() => void) | undefined>(undefined)
  const term = query.trim()

  // Scan only while finding. Streaming text can change the count, never pull the
  // reader back to a match after they have started reading its surroundings.
  function select(step: -1 | 0 | 1, refresh = false) {
    const content = contentRef.current
    if (!content) return
    const hits = findHits(content, term)
    const old = current.current
    const before = hits.findIndex(hit => hit.start === old?.start && hit.from === old.from)
    const at = before < 0 ? hits.length - 1 : (before + step + hits.length) % hits.length
    const hit = hits[at]
    clear.current?.()
    current.current = hit
    setPosition({ current: at + 1, total: hits.length })
    clear.current = undefined
    if (!hit) return
    const marker = mark(hit)
    clear.current = marker.clear
    if (!refresh) reveal(marker.range)
  }

  const scan = React.useEffectEvent((refresh: boolean) => select(0, refresh))
  React.useLayoutEffect(() => {
    const content = contentRef.current
    if (!content) return
    current.current = undefined
    scan(false)
    if (!term) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(() => { timer = undefined; scan(true) }, 250)
    })
    observer.observe(content, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden"] })
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      clear.current?.()
      clear.current = undefined
    }
  }, [contentRef, term])

  const move = (direction: -1 | 1) => term ? select(direction) : moveByPrompt(direction)
  return <div className="transcript-find" role="search" aria-label="대화에서 찾기">
    <div className="ghost-conversation__column">
      <Search size={16} aria-hidden="true"/>
      <input ref={inputRef} type="text" inputMode="search" autoFocus autoComplete="off" spellCheck={false}
        aria-label="대화 검색어" placeholder="불러온 대화에서 찾기" value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1) }
        }}/>
      <span role="status">{!term ? "내 메시지" : position.total ? `${position.current} / ${position.total}` : "결과 없음"}</span>
      <button type="button" disabled={!!term && !position.total} aria-label={term ? "이전 결과" : "내 이전 메시지"}
        title={term ? "이전 결과 (Shift + Enter)" : "내 이전 메시지 (Ctrl + Shift + ↑)"} onClick={() => move(-1)}><ChevronUp/></button>
      <button type="button" disabled={!!term && !position.total} aria-label={term ? "다음 결과" : "내 다음 메시지"}
        title={term ? "다음 결과 (Enter)" : "내 다음 메시지 (Ctrl + Shift + ↓)"} onClick={() => move(1)}><ChevronDown/></button>
      <button type="button" aria-label="대화 검색 닫기" title="닫기 (Esc)" onClick={close}><X/></button>
    </div>
  </div>
}
