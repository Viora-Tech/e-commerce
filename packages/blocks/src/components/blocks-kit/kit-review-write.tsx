'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { BUTTON } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'
import { WRITE } from './review-styles'

export type KitReviewWriteProps = {
  id?: string | undefined
  label: string
  variant: 'dark' | 'line' | 'raised' | 'quiet'
  caps: boolean
  phoneFull: boolean
  /** The pop-up's question. */
  title: string
  placeholder: string
  note: string
  editing?: boolean | undefined
}

type Found = { title: string; url: string; image: string | null }

const WAIT_MS = 200
const words = copy.reviews.write

/**
 * A "Write a review" button. A review is about a product, so it asks which one with a product
 * search, then opens that product's page at its review form.
 */
export default function KitReviewWrite({
  id,
  label,
  variant,
  caps,
  phoneFull,
  title,
  placeholder,
  note,
  editing = false,
}: KitReviewWriteProps) {
  // Hooks
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; products: Found[] } | null>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return setFound(null)
    const stop = new AbortController()
    const timer = window.setTimeout(async () => {
      // Sold out products too: people review what they bought before it sold out.
      const params = new URLSearchParams({
        q,
        'resources[type]': 'product',
        'resources[limit]': '8',
        'resources[options][unavailable_products]': 'show',
      })
      try {
        const res = await fetch(`/search/suggest.json?${params}`, { signal: stop.signal })
        const body = res.ok ? await res.json() : null
        setFound({ query: q, products: body?.resources?.results?.products ?? [] })
      } catch {
        if (!stop.signal.aborted) setFound({ query: q, products: [] })
      }
    }, WAIT_MS)
    return () => {
      stop.abort()
      window.clearTimeout(timer)
    }
  }, [query])

  // Event handlers
  const handleOpen = () => {
    if (editing) return
    setQuery('')
    dialog.current?.showModal()
    input.current?.focus()
  }
  const handleClose = () => dialog.current?.close()
  const handleOutside = (e: React.MouseEvent) => {
    if (e.target === dialog.current) handleClose()
  }

  // Early returns
  if (!label.trim()) return null

  // Render logic
  const button = [
    BUTTON.base,
    BUTTON[variant] ?? BUTTON.dark,
    // Raised and quiet have a height of their own, the other buttons' beside them.
    ...(variant === 'raised' || variant === 'quiet' ? [] : [BUTTON.large]),
    'cursor-pointer text-sm!',
  ]
  if (caps) button.push(BUTTON.caps)
  if (phoneFull) button.push('max-md:w-full')

  return (
    <div data-block-id={id} className={phoneFull ? 'flex max-md:w-full' : 'flex'}>
      <button type="button" className={button.join(' ')} onClick={handleOpen}>
        {label}
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a modal dialog by itself. */}
      <dialog
        ref={dialog}
        aria-label={title || label}
        className={WRITE.dialog}
        onClick={handleOutside}
      >
        <div className={WRITE.panel}>
          <button
            type="button"
            aria-label={copy.popup.close}
            className={WRITE.close}
            onClick={handleClose}
          >
            <Icon name="close" size={18} />
          </button>
          <p className={WRITE.eyebrow}>{label}</p>
          {title ? <h2 className={WRITE.title}>{title}</h2> : null}
          <div className={WRITE.field}>
            <Icon name="search" size={18} />
            <input
              ref={input}
              type="search"
              autoComplete="off"
              aria-label={words.search}
              placeholder={placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={WRITE.input}
            />
          </div>
          <ul aria-live="polite" className={WRITE.results}>
            {found?.products.map((p) => (
              <li key={p.url}>
                <a href={`${p.url.split('?')[0]}?write_review=1#reviews`} className={WRITE.result}>
                  {p.image ? <img src={p.image} alt="" className={WRITE.thumb} /> : null}
                  <span>{p.title}</span>
                  <span className={WRITE.cta}>{words.pick}</span>
                </a>
              </li>
            ))}
            {found && found.products.length > 0 ? null : (
              <li className={`p-3 ${WRITE.note}`}>
                {found ? words.none(found.query) : words.start}
              </li>
            )}
          </ul>
          {note ? <p className={WRITE.note}>{note}</p> : null}
        </div>
      </dialog>
    </div>
  )
}
