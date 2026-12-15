'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { PREDICTIVE } from './blocks-browse-styles'

/** One product as the storefront's `/api/search/suggest` returns it. */
type Suggestion = {
  handle: string
  title: string
  vendor: string | null
  pricePaise: number | null
  mrpPaise: number | null
  available: boolean
  image: { url: string; alt: string | null } | null
}

type BlocksPredictiveSearchProps = {
  placeholder: string
  /** At most this many suggestions. */
  limit: number
  /** In the editor nothing is fetched. */
  editing: boolean
}

const DEBOUNCE_MS = 200

/**
 * Predictive search for the header: a search field that lists matching products while the
 * shopper types (the storefront's own `/api/search/suggest`), with a link to every result. Enter
 * opens the search page; Escape closes the list; the arrow keys move through it.
 */
export default function BlocksPredictiveSearch({
  placeholder,
  limit,
  editing,
}: BlocksPredictiveSearchProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const listId = useId()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Suggestion[] | null>(null)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const term = q.trim()
    if (editing || term.length < 2) {
      setResults(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
        })
        setResults(res.ok ? ((await res.json()) as Suggestion[]) : [])
      } catch {
        // Aborted by the next keystroke, or offline: keep what is shown.
      }
    }, DEBOUNCE_MS)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [q, editing])
  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [])

  // Event handlers
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return setOpen(false)
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const stops = [...(root.current?.querySelectorAll<HTMLElement>('input, a') ?? [])]
    if (stops.length < 2) return
    e.preventDefault()
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === 'ArrowDown' ? (at + 1) % stops.length : (at - 1 + stops.length) % stops.length
    stops[next]?.focus()
  }

  // Render logic
  const term = q.trim()
  const shown = (results ?? []).slice(0, Math.max(1, limit))
  const showPanel = open && results !== null && term.length >= 2

  return (
    <div ref={root} className={PREDICTIVE.root} data-slot="predictive-search">
      <form action="/search" method="get" className={PREDICTIVE.form}>
        <label className={PREDICTIVE.field}>
          <Icon name="search" size={16} />
          <input
            type="search"
            name="q"
            value={q}
            autoComplete="off"
            placeholder={placeholder || copy.ui.searchPlaceholder}
            aria-label={copy.ui.search}
            aria-controls={listId}
            onKeyDown={handleKeyDown}
            className={PREDICTIVE.input}
            onChange={(e) => {
              setQ(e.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
          />
        </label>
      </form>
      {showPanel ? (
        <div id={listId} className={PREDICTIVE.panel}>
          {shown.length === 0 ? (
            <p className={`m-0 ${PREDICTIVE.empty}`}>{copy.ui.noSuggestions(term)}</p>
          ) : (
            <>
              <p className={`m-0 ${PREDICTIVE.heading}`}>{copy.ui.suggestions}</p>
              {shown.map((s) => (
                <a
                  key={s.handle}
                  href={`/products/${s.handle}`}
                  className={PREDICTIVE.item}
                  onKeyDown={handleKeyDown}
                >
                  <span className={PREDICTIVE.thumb}>
                    {s.image ? <img src={s.image.url} alt="" loading="lazy" /> : null}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className={PREDICTIVE.name}>{s.title}</span>
                    <span className={PREDICTIVE.meta}>
                      {s.available
                        ? s.pricePaise !== null
                          ? formatPaise(s.pricePaise)
                          : ''
                        : copy.ui.soldOut}
                    </span>
                  </span>
                </a>
              ))}
            </>
          )}
          <a
            href={`/search?q=${encodeURIComponent(term)}`}
            className={PREDICTIVE.all}
            onKeyDown={handleKeyDown}
          >
            {copy.ui.seeAll(term)}
          </a>
        </div>
      ) : null}
    </div>
  )
}
