// App-owned UI. Retained-source notices: ./LICENSE.
import * as React from "react"
import { ArrowDown, TextSearch } from "lucide-react"

import { ComposerNavigation } from "./composer"
import { TranscriptFind } from "./transcript-find"
import { ScrollRail } from "./scroll-rail"
import { updateScrollFade } from "./scroll-fade"
import { cn } from "./utils"

export interface ConversationProps {
  label: string
  transcriptLabel: string
  children: React.ReactNode
  header?: React.ReactNode
  composer: React.ReactNode
  footer?: React.ReactNode
  className?: string
  scrollKey?: string | number
  /** Changing it means the owner just acted (sent a message): follow the latest again wherever the view was. */
  followKey?: string | number
  jumpToLatestLabel: string
  navigationEnabled: boolean
  /** Archived conversations have no editable composer to host navigation. */
  standaloneNavigation?: boolean
  /** Off when the pane leaves search to its keyboard shortcut, as a coding session does. Default on. */
  searchButton?: boolean
}

/** Extra article props (ref, handlers) let a context menu trigger wrap the message with `asChild`. */
export interface ConversationMessageProps extends Omit<React.ComponentProps<"article">, "role" | "children"> {
  role: "user" | "assistant"
  label: string
  children: React.ReactNode
  actions?: React.ReactNode
  className?: string
}

export interface ConversationActivityProps {
  summary: React.ReactNode
  children: React.ReactNode
  defaultOpen?: boolean
  className?: string
}

const BOTTOM_THRESHOLD = 48

/** A local scrolling conversation frame with a fixed composer dock. */
export function Conversation({
  label,
  transcriptLabel,
  children,
  header,
  composer,
  footer,
  className,
  scrollKey,
  followKey,
  jumpToLatestLabel,
  navigationEnabled,
  standaloneNavigation,
  searchButton = true,
}: ConversationProps) {
  const viewportRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const hasMountedRef = React.useRef(false)
  const nearBottomRef = React.useRef(true)
  const disclosureRef = React.useRef<HTMLElement | null>(null)
  const [showJumpToLatest, setShowJumpToLatest] = React.useState(false)

  const motion = React.useRef<number | null>(null)
  const cancelMotion = React.useCallback(() => {
    if (motion.current !== null) cancelAnimationFrame(motion.current)
    motion.current = null
  }, [])
  React.useLayoutEffect(() => cancelMotion, [cancelMotion])

  const jumpToLatest = React.useCallback(() => {
    cancelMotion()
    const viewport = viewportRef.current
    if (!viewport) return
    viewport.scrollTop = viewport.scrollHeight
    updateScrollFade(viewport)
    nearBottomRef.current = true
    setShowJumpToLatest(false)
  }, [cancelMotion])

  const syncPosition = React.useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    updateScrollFade(viewport)
    nearBottomRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= BOTTOM_THRESHOLD
    setShowJumpToLatest(!nearBottomRef.current)
  }, [])

  // Only explicit jumps animate. Retarget the tail if a response is streaming;
  // ordinary following and direct input must never wait for an animation.
  function moveTo(top: number | "latest", animate = true) {
    const viewport = viewportRef.current
    if (!viewport) return
    cancelMotion()
    const start = viewport.scrollTop
    const destination = () => {
      const end = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      return top === "latest" ? end : Math.max(0, Math.min(end, top))
    }
    const distance = Math.abs(start - destination())
    const finish = () => {
      motion.current = null
      viewport.scrollTop = destination()
      syncPosition()
    }
    if (!animate || distance < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish()
      return
    }
    const began = performance.now()
    const duration = Math.min(300, 145 + distance / 6)
    const tick = (now: number) => {
      const t = Math.max(0, (now - began) / duration)
      if (t >= 1) { finish(); return }
      viewport.scrollTop = start + (destination() - start) * (1 - (1 - t) ** 3)
      motion.current = requestAnimationFrame(tick)
    }
    motion.current = requestAnimationFrame(tick)
  }

  React.useLayoutEffect(() => {
    if (motion.current !== null) return
    if (!hasMountedRef.current || nearBottomRef.current) {
      jumpToLatest()
    } else {
      setShowJumpToLatest(true)
    }
    hasMountedRef.current = true
  }, [jumpToLatest, scrollKey])

  React.useLayoutEffect(() => {
    if (followKey === undefined) return
    jumpToLatest()
  }, [jumpToLatest, followKey])

  React.useEffect(() => {
    const content = contentRef.current
    if (!content) return

    const observer = new ResizeObserver(() => {
      if (motion.current !== null) return
      const summary = disclosureRef.current
      if (summary) {
        disclosureRef.current = null
        const viewport = viewportRef.current
        if (viewport) {
          // Keep the trigger where it was unless it is at the bottom edge. In that case
          // reveal the first lines, without following the rest of a long disclosure.
          const details = summary.parentElement
          if (details instanceof HTMLDetailsElement && details.open) {
            const summaryBottom = summary.getBoundingClientRect().bottom
            const evidence = Math.min(96, viewport.clientHeight / 4, details.getBoundingClientRect().bottom - summaryBottom)
            const overlap = summaryBottom + evidence - viewport.getBoundingClientRect().bottom
            if (overlap > 0) viewport.scrollTop += overlap
          }
          syncPosition()
        }
        return
      }
      if (nearBottomRef.current) jumpToLatest()
      else syncPosition()
    })
    observer.observe(content)
    if (viewportRef.current) observer.observe(viewportRef.current)
    return () => observer.disconnect()
  }, [jumpToLatest, syncPosition])

  // Layout shifts (a disclosure folding, reasoning collapsing into its summary, scroll anchoring) also fire
  // scroll events. Only scrolling the owner did recently may stop following the latest turn.
  const lastUserScrollRef = React.useRef(0)
  const pointerHeldRef = React.useRef(false)
  const markUserScroll = React.useCallback(() => {
    lastUserScrollRef.current = Date.now()
    if (motion.current !== null) {
      cancelMotion()
      syncPosition()
    }
  }, [cancelMotion, syncPosition])
  // A held pointer (scrollbar thumb drag) keeps counting as the owner's scrolling until release.
  const holdPointer = React.useCallback(() => {
    pointerHeldRef.current = true
    markUserScroll()
    const release = () => { pointerHeldRef.current = false; markUserScroll(); window.removeEventListener("pointerup", release); window.removeEventListener("pointercancel", release) }
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
  }, [markUserScroll])
  const handleTranscriptScroll = React.useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    updateScrollFade(viewport)
    if (motion.current !== null) return
    const distanceFromBottom =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
    const isNearBottom = distanceFromBottom <= BOTTOM_THRESHOLD
    if (!isNearBottom && nearBottomRef.current && !pointerHeldRef.current && Date.now() - lastUserScrollRef.current > 800) {
      jumpToLatest()
      return
    }
    nearBottomRef.current = isNearBottom
    setShowJumpToLatest(!isNearBottom)
  }, [jumpToLatest])

  const [finding, setFinding] = React.useState(false)
  const searchInput = React.useRef<HTMLInputElement>(null)
  const returnFocus = React.useRef<HTMLElement | null>(null)
  const openFind = () => {
    if (finding) { searchInput.current?.select(); return }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setFinding(true)
  }
  const closeFind = () => {
    setFinding(false)
    const target = returnFocus.current
    const restore = target?.isConnected && target !== document.body ? target : viewportRef.current
    restore?.focus({ preventScroll: true })
  }

  function reveal(range: Range) {
    const viewport = viewportRef.current
    if (!viewport) return
    // Long code and tool receipts can have their own scroll axes.
    let parent = range.startContainer.parentElement
    while (parent && parent !== viewport) {
      const bounds = parent.getBoundingClientRect()
      const rect = range.getBoundingClientRect()
      if (parent.scrollWidth > parent.clientWidth && (rect.left < bounds.left || rect.right > bounds.right)) parent.scrollLeft += rect.left - bounds.left - 16
      if (parent.scrollHeight > parent.clientHeight && (rect.top < bounds.top || rect.bottom > bounds.bottom)) parent.scrollTop += rect.top - bounds.top - 16
      parent = parent.parentElement
    }
    moveTo(viewport.scrollTop + range.getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientHeight / 3, false)
  }

  function moveByPrompt(direction: -1 | 1) {
    const viewport = viewportRef.current
    if (!viewport) return
    const origin = viewport.getBoundingClientRect().top
    const rows = viewport.querySelectorAll<HTMLElement>('article[data-role="user"]')
    for (let i = direction === 1 ? 0 : rows.length - 1; i >= 0 && i < rows.length; i += direction) {
      const delta = rows[i].getBoundingClientRect().top - origin - 16
      if (direction * delta > 8) {
        moveTo(viewport.scrollTop + delta)
        return
      }
    }
    moveTo(direction === -1 ? 0 : "latest")
  }

  function navigate(event: React.KeyboardEvent<HTMLElement>) {
    const viewport = viewportRef.current
    if (!viewport || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.metaKey) return
    const target = event.target
    if (!(target instanceof HTMLElement) || target.closest(".ghost-conversation") !== event.currentTarget) return
    if (finding && event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      closeFind()
      return
    }
    if (!event.ctrlKey || !navigationEnabled) return
    if (target.closest('input, textarea, select, [contenteditable="true"]') && !target.matches(".ghost-composer__textarea, .transcript-find input")) return
    if (event.shiftKey && event.code === "KeyF") {
      event.preventDefault()
      openFind()
    } else if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault()
      moveByPrompt(event.key === "ArrowUp" ? -1 : 1)
    } else if (!event.shiftKey && (event.key === "End" || event.key === "Home")) {
      if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) && target.value) return
      event.preventDefault()
      moveTo(event.key === "Home" ? 0 : "latest")
    }
  }

  const navigation = navigationEnabled && searchButton && (
    <div className="transcript-navigation" role="group" aria-label="대화 탐색">
      <button type="button" aria-label="대화에서 찾기" aria-expanded={finding} title="대화에서 찾기 (Ctrl + Shift + F)"
        aria-keyshortcuts="Control+Shift+F" onClick={finding ? closeFind : openFind}><TextSearch aria-hidden="true"/></button>
    </div>
  )

  return (
    <section
      onKeyDown={navigate}
      data-slot="ghost-conversation"
      aria-label={label}
      className={cn("ghost-conversation", className)}
    >
      {header != null && (
        <header className="ghost-conversation__header">
          <div className="ghost-conversation__column">{header}</div>
        </header>
      )}

      {finding && <TranscriptFind contentRef={contentRef} inputRef={searchInput} reveal={reveal} moveByPrompt={moveByPrompt} close={closeFind}/>}
      <div className="ghost-conversation__transcript-frame">
        <div
          ref={viewportRef}
          className="ghost-conversation__transcript scroll-fade"
          role="region"
          aria-label={transcriptLabel}
          tabIndex={0}
          onScroll={handleTranscriptScroll}
          onWheel={markUserScroll}
          onTouchMove={markUserScroll}
          onPointerDown={holdPointer}
          onKeyDown={markUserScroll}
          onClickCapture={(event) => {
            const summary = event.target instanceof Element ? event.target.closest("summary") : null
            if (summary) disclosureRef.current = summary
          }}
        >
          <div ref={contentRef} className="ghost-conversation__column ghost-conversation__transcript-content">
            <div className="ghost-conversation__messages">{children}</div>
          </div>
        </div>
        {navigationEnabled && showJumpToLatest && (
          <button type="button" className="ghost-conversation__jump" aria-label={jumpToLatestLabel}
            title={jumpToLatestLabel} onClick={() => {
              moveTo("latest")
              viewportRef.current?.focus({ preventScroll: true })
            }}><ArrowDown size={19} aria-hidden="true"/></button>
        )}
        <ScrollRail viewportRef={viewportRef} contentRef={contentRef} onScrub={markUserScroll} />
      </div>

      <div className="ghost-conversation__dock">
        <div className="ghost-conversation__column">
          {standaloneNavigation ? <div className="transcript-readonly">{composer}{navigation}</div> :
            <ComposerNavigation.Provider value={navigation}>{composer}</ComposerNavigation.Provider>}
          {footer != null && <div className="ghost-conversation__footer">{footer}</div>}
        </div>
      </div>
    </section>
  )
}

/** A speaker-labelled article in the conversation transcript. */
export function ConversationMessage({
  role,
  label,
  children,
  actions,
  className,
  ...rest
}: ConversationMessageProps) {
  return (
    <article
      {...rest}
      data-slot="ghost-conversation-message"
      data-role={role}
      aria-label={label}
      className={cn("ghost-conversation-message", className)}
    >
      <div className="ghost-conversation-message__content">{children}</div>
      {actions != null && <div className="ghost-conversation-message__actions">{actions}</div>}
    </article>
  )
}

/** A native disclosure for collapsible activity or supporting details. */
export function ConversationActivity({
  summary,
  children,
  defaultOpen = false,
  className,
}: ConversationActivityProps) {
  return (
    <details
      data-slot="ghost-conversation-activity"
      className={cn("ghost-conversation-activity", className)}
      open={defaultOpen}
    >
      <summary className="ghost-conversation-activity__summary">
        <span>{summary}</span>
      </summary>
      <div className="ghost-conversation-activity__content">{children}</div>
    </details>
  )
}
