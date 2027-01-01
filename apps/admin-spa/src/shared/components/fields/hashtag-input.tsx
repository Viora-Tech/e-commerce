'use client'

import { Plus, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { type ClipboardEvent, type KeyboardEvent, useState } from 'react'
import { cleanHashtag, splitHashtags } from '@/lib/hashtags'

type HashtagInputProps = {
  id?: string | undefined
  /** The tags without "#", in order. */
  tags: readonly string[]
  onChange: (tags: string[]) => void
  /** Tags offered under the box (AI ideas, the store's defaults, the product's tags). */
  suggestions?: readonly string[]
  /** The most tags allowed (Instagram takes 30). */
  max: number
  placeholder?: string | undefined
  labels: {
    /** Read out for a chip's remove button: "Remove #gaming". */
    remove: (tag: string) => string
    /** The heading over the suggestions: "Suggested". */
    suggested: string
  }
  /** A line on the counter's left, e.g. why X needs fewer tags. */
  note?: string | null | undefined
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Hashtags as removable "#chips" that wrap onto new lines, with the typing box after the last
 * one: Enter, space or comma adds what was typed, a paste adds every tag in it, Backspace in an
 * empty box takes the last chip off. Duplicates (any case) are skipped. Suggestions not yet
 * added sit under the box; a tap adds one.
 */
export default function HashtagInput({
  id,
  tags,
  onChange,
  suggestions = [],
  max,
  placeholder,
  labels,
  note,
}: HashtagInputProps) {
  // Hooks
  const [draft, setDraft] = useState('')

  // Helpers
  const add = (incoming: readonly string[]) => {
    const next = [...tags]
    for (const t of incoming) {
      if (next.length >= max) break
      if (!next.some((n) => same(n, t))) next.push(t)
    }
    if (next.length !== tags.length) onChange(next)
  }
  const commit = () => {
    add(splitHashtags(draft))
    setDraft('')
  }

  // Event handlers
  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      e.preventDefault()
      commit()
    } else if (e.key === 'Backspace' && draft === '' && tags.length) {
      onChange(tags.slice(0, -1))
    }
  }
  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    add(splitHashtags(`${draft} ${e.clipboardData.getData('text')}`))
    setDraft('')
  }

  // Render logic
  const open = [...new Set(suggestions.map(cleanHashtag).filter(Boolean))]
    .filter((s) => !tags.some((t) => same(t, s)))
    .slice(0, 20)
  const full = tags.length >= max

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-input-surface px-2 py-1.5 shadow-input focus-within:border-ring focus-within:ring-2 focus-within:ring-ring">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5 text-caption font-medium text-foreground"
          >
            <span className="truncate">#{tag}</span>
            <button
              type="button"
              aria-label={labels.remove(tag)}
              onClick={() => onChange(tags.filter((t) => t !== tag))}
              className="flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKey}
          onPaste={handlePaste}
          onBlur={commit}
          disabled={full}
          placeholder={tags.length ? undefined : placeholder}
          autoComplete="off"
          className="min-w-[8rem] flex-1 bg-transparent py-0.5 text-body text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
      </div>
      <div className="flex items-start justify-between gap-3">
        <span className="text-caption text-muted-foreground">{note}</span>
        <span
          className={cn(
            'shrink-0 text-caption tabular-nums',
            full ? 'text-attention' : 'text-muted-foreground',
          )}
        >
          {tags.length} / {max}
        </span>
      </div>
      {open.length && !full ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-caption text-muted-foreground">{labels.suggested}</span>
          {open.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add([s])}
              className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-border px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
            >
              <Plus className="size-3" aria-hidden />#{s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
