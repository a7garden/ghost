/** Clamp WebKit's rubber-band overscroll. A few hidden pixels should not dim a whole line. */
export function scrollFadeLengths(offset: number, overflow: number) {
  const above = Math.max(0, Math.min(overflow, offset))
  const below = Math.max(0, overflow - above)
  return { top: Math.min(28, Math.floor(above)), bottom: Math.min(64, Math.floor(below)) }
}

/** Fade only clipped edges, independently of the larger follow-latest threshold. */
export function updateScrollFade(view: HTMLElement) {
  const overflow = view.scrollHeight - view.clientHeight
  const { top, bottom } = scrollFadeLengths(view.scrollTop, overflow)
  view.toggleAttribute("data-scrollable", overflow > 1)
  view.style.setProperty("--fade-top", top + "px")
  view.style.setProperty("--fade-bottom", bottom + "px")
}

/** React ref for an independently scrolling answer list or evidence region.
 * The transcript already tracks scroll and resize, so it calls updateScrollFade directly. */
export function answerScrollFade(view: HTMLElement | null) {
  if (!view) return
  const update = () => updateScrollFade(view)
  const resize = new ResizeObserver(update)
  const observe = () => {
    resize.disconnect()
    resize.observe(view)
    for (const child of view.children) resize.observe(child)
  }
  observe()
  const changes = new MutationObserver(observe)
  changes.observe(view, { childList: true })
  view.addEventListener("scroll", update, { passive: true })
  return () => {
    view.removeEventListener("scroll", update)
    changes.disconnect()
    resize.disconnect()
  }
}
