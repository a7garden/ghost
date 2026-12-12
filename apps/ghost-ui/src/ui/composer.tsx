// App-owned UI. Retained-source notices: ./LICENSE.
import * as React from "react"
import { ArrowUp } from "lucide-react"

import { Button } from "./button"
import { cn } from "./utils"
import { haptic } from "../host/shell"
import { recallPrompt, type Recall } from "./prompt-history"

/** Fixed lane beside the draft; conversation controls must not reflow it while scrolling. */
export const ComposerNavigation = React.createContext<React.ReactNode>(null)

export interface ComposerProps {
  value: string
  onValueChange: (value: string) => void
  onSubmit: (value: string) => void
  /** Accessible name of the text field; visually carried by the placeholder and header. */
  label: string
  placeholder: string
  submitLabel: string
  showSubmitLabel?: boolean
  inputId?: string
  disabled?: boolean
  pending?: boolean
  /** The caller has sendable content outside the text field, such as a ready attachment. */
  canSubmitEmpty?: boolean
  keepInputEnabledWhilePending?: boolean
  /** Owner text only, in this conversation, oldest first. Never recover attachments or permissions. */
  promptHistory?: () => string[]
  /** The addressed Ghost is generating: the surface carries a travelling signal edge. */
  running?: boolean
  /** Above the text: addressing and mode. */
  header?: React.ReactNode
  /** Directly above the text: files on their way with the message. */
  tray?: React.ReactNode
  /** Between the text and the controls: fields a mode adds. */
  extension?: React.ReactNode
  /** Bottom-left: the + menu (attach, assign, send later). */
  leading?: React.ReactNode
  footer?: React.ReactNode
  /** Bottom-right before send: model choice, cancel. */
  trailing?: React.ReactNode
  /** Files dropped on or pasted into the composer. */
  onFiles?: (files: File[]) => void
  /** Runs before the composer's own keys; `preventDefault()` keeps Enter from sending (e.g. to pick a suggestion). */
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onSelect?: (event: React.SyntheticEvent<HTMLTextAreaElement>) => void
  /** Combobox wiring for the text field while suggestions float above it. */
  inputAria?: Pick<React.AriaAttributes, "aria-expanded" | "aria-controls" | "aria-activedescendant" | "aria-autocomplete"> & { role?: "combobox" }
  /** Floats just above the composer: suggestions for what is being typed. */
  above?: React.ReactNode
  /** Unsent lines written into the empty field itself; they replace the placeholder while shown. */
  ghost?: React.ReactNode
  inputRef?: React.Ref<HTMLTextAreaElement>
  describedBy?: string
  className?: string
}

/** Controlled, auto-growing message composer. The owner clears the draft after submission. */
export function Composer({
  value,
  onValueChange,
  onSubmit,
  label,
  placeholder,
  submitLabel,
  showSubmitLabel = false,
  inputId,
  disabled = false,
  pending = false,
  canSubmitEmpty = false,
  keepInputEnabledWhilePending = false,
  promptHistory,
  running = false,
  header,
  tray,
  extension,
  leading,
  footer,
  trailing,
  onFiles,
  onKeyDown,
  onSelect,
  inputAria,
  above,
  ghost,
  inputRef,
  describedBy,
  className,
}: ComposerProps) {
  const recall = React.useRef<Recall | null>(null)
  const navigation = React.useContext(ComposerNavigation)
  const generatedId = React.useId()
  const resolvedInputId = inputId ?? generatedId
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const trimmedValue = value.trim()
  const canSubmit = (trimmedValue.length > 0 || canSubmitEmpty) && !disabled && !pending

  const setInputRef = React.useCallback(
    (node: HTMLTextAreaElement | null) => {
      textareaRef.current = node
      if (typeof inputRef === "function") inputRef(node)
      else if (inputRef) inputRef.current = node
    },
    [inputRef],
  )

  const resize = React.useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    const scrollTop = textarea.scrollTop
    textarea.style.height = "auto"
    textarea.style.height = `${textarea.scrollHeight}px`
    textarea.scrollTop = scrollTop
  }, [])

  React.useLayoutEffect(resize, [resize, value, placeholder, ghost !== undefined])

  React.useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    let previousWidth = textarea.getBoundingClientRect().width
    const observer = new ResizeObserver(() => {
      const nextWidth = textarea.getBoundingClientRect().width
      if (nextWidth === previousWidth) return
      previousWidth = nextWidth
      resize()
    })
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [resize])

  const submit = () => {
    if (!canSubmit) return
    haptic()
    onSubmit(trimmedValue)
  }

  const [dragging, setDragging] = React.useState(false)
  const dragDepth = React.useRef(0)
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files")
  const dropHandlers = onFiles && !disabled && !pending ? {
    onDragEnter: (event: React.DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); dragDepth.current += 1; setDragging(true) },
    onDragOver: (event: React.DragEvent) => { if (hasFiles(event)) event.preventDefault() },
    onDragLeave: () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault(); dragDepth.current = 0; setDragging(false)
      const files = Array.from(event.dataTransfer.files)
      if (files.length) onFiles(files)
    },
  } : {}

  return (
    <div data-slot="ghost-composer" data-running={running || undefined} data-dragging={dragging || undefined} aria-busy={pending || undefined} className={cn("ghost-composer", className)} {...dropHandlers}>
      {above}
      <label className="ghost-composer__label ghost-composer__label--visually-hidden" htmlFor={resolvedInputId}>{label}</label>
      <div className="ghost-composer__surface">
        {header}
        {tray}
        <div className="ghost-composer__field" data-ghost={ghost ? "" : undefined}>
          <textarea
            ref={setInputRef}
            id={resolvedInputId}
            value={value}
            onChange={(event) => { recall.current = null; onValueChange(event.target.value) }}
            onSelect={onSelect}
            onKeyDown={(event) => {
              if ((pending && !keepInputEnabledWhilePending) || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              onKeyDown?.(event)
              if (event.defaultPrevented) return
              const { key, currentTarget: field } = event
              if (promptHistory && (key === "ArrowUp" || key === "ArrowDown") &&
                  !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
                  field.selectionStart === value.length && field.selectionEnd === value.length) {
                const next = recallPrompt(recall.current, value, key, promptHistory)
                if (next) {
                  event.preventDefault()
                  recall.current = next
                  onValueChange(next.prompts[next.index] ?? "")
                  return
                }
              }
              recall.current = null
              if (key === "Enter" && !matchMedia("(pointer: coarse)").matches && !event.shiftKey) {
                event.preventDefault()
                submit()
              }
            }}
            onPaste={onFiles && !pending ? (event) => {
              const files = Array.from(event.clipboardData.files)
              if (files.length) { event.preventDefault(); onFiles(files) }
            } : undefined}
            placeholder={ghost ? "" : placeholder}
            rows={1}
            disabled={disabled}
            readOnly={pending && !keepInputEnabledWhilePending}
            aria-describedby={describedBy}
            {...inputAria}
            className="ghost-composer__textarea"
          />
          {ghost}
          {navigation}
        </div>
        {extension}
        <div className="ghost-composer__footer">
          {leading}
          <div className="ghost-composer__footer-slot">{footer}</div>
          <div className="ghost-composer__footer-actions">
            {trailing}
            <Button type="button" size={showSubmitLabel ? "default" : "icon"} data-labeled={showSubmitLabel || undefined}
              aria-label={submitLabel} title={submitLabel} disabled={!canSubmit} onClick={submit}
              style={showSubmitLabel ? undefined : { borderRadius: 'var(--composer-send-radius, var(--radius-control))' }}
              className={cn("ghost-composer__send disabled:opacity-100 disabled:bg-hover-2 disabled:text-ink-3",
                showSubmitLabel ? "h-[var(--composer-action-size,34px)]" : "size-[var(--composer-action-size,34px)]")}>
              {showSubmitLabel && <span>{submitLabel}</span>}
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
