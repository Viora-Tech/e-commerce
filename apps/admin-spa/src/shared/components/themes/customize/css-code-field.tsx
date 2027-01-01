'use client'

import { cn } from '@commerce/ui/lib/utils'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { cssProblem } from '@/lib/css-problem'

type CssCodeFieldProps = {
  label: string
  /** The CSS in use. */
  value: string
  onChange: (css: string) => void
  max: number
  /** Whose CSS this is (a section's id): what is typed but not valid yet waits under it. */
  draftKey: string
  /** A section's CSS, scoped to it; off for the whole store's. */
  nested: boolean
  /** The grey line under the box. */
  note: string
  placeholder?: string | undefined
}

/** How long typing must pause before an unfinished line is called a mistake. */
const PAUSE_MS = 600

/**
 * Text that is not valid CSS yet, per box, so picking another section does not lose it. It lasts
 * until the editor closes, as it was never part of the theme. `over`: the valid CSS it was typed
 * over; an undo that changes that drops the draft.
 */
type Draft = { text: string; over: string }
const drafts = new Map<string, Draft>()
/** Per theme too (the editor's address): two themes can hold the same section ids. */
const draftAt = (key: string) =>
  `${typeof window === 'undefined' ? '' : window.location.pathname}#${key}`

/**
 * Custom CSS (Figma "Editor sidebars · Shopify copy", frame 60): a mono code box eight lines tall
 * with line numbers. A mistake turns the border red and says which line it is on; the page keeps
 * the last valid CSS until it is fixed.
 */
export default function CssCodeField({
  label,
  value,
  onChange,
  max,
  draftKey,
  nested,
  note,
  placeholder,
}: CssCodeFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.css)
  const id = useId()
  const gutter = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Draft | null>(() => drafts.get(draftAt(draftKey)) ?? null)
  const [typing, setTyping] = useState(false)
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(pause.current), [])

  // Event handlers
  const handleChange = (next: string) => {
    setTyping(true)
    clearTimeout(pause.current)
    pause.current = setTimeout(() => setTyping(false), PAUSE_MS)
    if (cssProblem(next, { nested })) {
      const unsent = { text: next, over: value }
      drafts.set(draftAt(draftKey), unsent)
      setDraft(unsent)
      return
    }
    drafts.delete(draftAt(draftKey))
    setDraft(null)
    onChange(next)
  }
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.shiftKey || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    // insertText keeps the browser's own undo history (setting value would wipe it).
    document.execCommand('insertText', false, '  ')
  }

  // Render logic
  const text = draft?.over === value ? draft.text : value
  const problem = typing ? null : cssProblem(text, { nested })
  const count = Math.max(1, text.split('\n').length)

  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          'relative flex h-44 overflow-hidden rounded-lg border bg-muted/40 transition-colors duration-150 motion-reduce:transition-none',
          problem
            ? 'border-danger focus-within:ring-1 focus-within:ring-danger'
            : 'border-input focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground',
        )}
      >
        <div aria-hidden className="w-8 shrink-0 overflow-hidden select-none">
          <div
            ref={gutter}
            className="py-2 pr-2 text-right font-mono text-xs leading-5 text-muted-foreground tabular-nums"
          >
            {Array.from({ length: count }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a line number is its position.
              <div key={i} className={cn('h-5', problem?.line === i + 1 && 'text-danger')}>
                {i + 1}
              </div>
            ))}
          </div>
        </div>
        <textarea
          value={text}
          maxLength={max}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label={label}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-problem ${id}-note`}
          placeholder={placeholder}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => setTyping(false)}
          onKeyDown={handleKeyDown}
          onScroll={(e) => {
            if (gutter.current)
              gutter.current.style.transform = `translateY(-${e.currentTarget.scrollTop}px)`
          }}
          className="min-w-0 flex-1 resize-none bg-transparent py-2 pr-2 pl-1 font-mono text-xs leading-5 text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      <p id={`${id}-problem`} role="status" className="text-xs text-danger empty:hidden">
        {problem ? copy.problem(problem.line, copy.kinds[problem.kind](problem.near)) : null}
      </p>
      <p id={`${id}-note`} className="text-xs text-muted-foreground">
        {note}
      </p>
    </div>
  )
}
