'use client'

import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { checkoutContent } from '@/data/checkout'
import { CK_INPUT, CK_INPUT_FILLED, CK_INPUT_HEIGHT, CK_LABEL } from '@/lib/checkout-classes'

type Option = readonly [string, string]

type CheckoutSelectProps = {
  id: string
  label: string
  value: string
  options: readonly Option[]
  onChange: (value: string) => void
  onBlur?: () => void
  error?: string | null | undefined
  autoComplete?: string
  required?: boolean
  /** Filled in by the checkout (State from the PIN code): soft grey with a brief highlight. */
  filled?: boolean
}

const content = checkoutContent.selectPicker
/** Lists longer than this get a search box (a state list does, a short list does not). */
const SEARCH_FROM = 8

/** The options a search keeps, by label. */
function matching(options: readonly Option[], query: string): readonly Option[] {
  const needle = query.trim().toLowerCase()
  return needle ? options.filter(([, text]) => text.toLowerCase().includes(needle)) : options
}

/**
 * A dropdown in the checkout's field look, drawn like the Country picker (owner, 1 Dec 2026: not
 * the browser's own list): a button opens the options, long lists with a search. Arrows move,
 * Enter picks, Escape closes. A hidden native select stays in the page so the browser can still
 * autofill it (State from a saved address).
 */
export default function CheckoutSelect({
  id,
  label,
  value,
  options,
  onChange,
  onBlur,
  error,
  autoComplete,
  required,
  filled = false,
}: CheckoutSelectProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    ;(search.current ?? list.current)?.focus()
    const close = (e: PointerEvent) => {
      if (root.current?.contains(e.target as Node)) return
      setOpen(false)
      onBlur?.()
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open, onBlur])

  // Event handlers
  const handleOpen = () => {
    setQuery('')
    setActive(
      Math.max(
        0,
        options.findIndex(([v]) => v === value),
      ),
    )
    setOpen((was) => !was)
  }
  const handlePick = (v: string) => {
    onChange(v)
    setOpen(false)
    trigger.current?.focus()
    onBlur?.()
  }
  const handleKey = (e: KeyboardEvent<HTMLElement>) => {
    const shownNow = matching(options, query)
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, shownNow.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      // The list sits inside the checkout's form: Enter picks, it never submits.
      e.preventDefault()
      const pick = shownNow[active]
      if (pick) handlePick(pick[0])
    }
  }

  // Render logic
  const searchable = options.length > SEARCH_FROM
  const shown = matching(options, query)
  const current = options.find(([v]) => v === value)
  const listId = `${id}-list`
  const activeId = shown[active] ? `${listId}-${active}` : undefined

  return (
    <div ref={root} className="relative flex min-w-0 flex-col gap-2">
      <span id={`${id}-label`} className={CK_LABEL}>
        {label}
        {required ? (
          <span aria-hidden="true" className="ms-0.5 text-ck-danger">
            *
          </span>
        ) : null}
      </span>
      <select
        aria-hidden="true"
        tabIndex={-1}
        name={id}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onClick={handleOpen}
        className={`${filled ? CK_INPUT_FILLED : CK_INPUT} ${CK_INPUT_HEIGHT} flex cursor-pointer items-center gap-2 text-left`}
      >
        <span className="min-w-0 flex-1 truncate">{current?.[1] ?? ''}</span>
        <CheckoutIcon name="chevron" className="size-4 shrink-0 text-ck-muted" />
      </button>
      {open ? (
        <div className="absolute inset-x-0 top-full z-20 mt-1 flex min-w-[12rem] flex-col overflow-hidden rounded-ck bg-ck-bg [box-shadow:var(--ck-section-shadow)]">
          {searchable ? (
            <div className="flex items-center gap-2 border-b border-ck-line px-3.5">
              <CheckoutIcon name="search" className="size-4 shrink-0 text-ck-muted" />
              <input
                ref={search}
                type="text"
                role="combobox"
                aria-controls={listId}
                aria-expanded="true"
                aria-activedescendant={activeId}
                aria-label={content.search}
                placeholder={content.search}
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setActive(0)
                }}
                onKeyDown={handleKey}
                className="h-11 min-w-0 flex-1 bg-transparent! text-[1rem]! text-ck-ink! outline-none placeholder:text-ck-faint lg:text-[0.9375rem]!"
              />
            </div>
          ) : null}
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label={label}
            aria-activedescendant={searchable ? undefined : activeId}
            tabIndex={searchable ? undefined : -1}
            onKeyDown={searchable ? undefined : handleKey}
            className="max-h-60 overflow-y-auto p-1 outline-none"
          >
            {shown.map(([v, text], i) => (
              <div
                key={v}
                id={`${listId}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={v === value}
                onPointerEnter={() => setActive(i)}
                onClick={() => handlePick(v)}
                onKeyDown={undefined}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.5rem] px-2.5 text-[0.9375rem] text-ck-ink ${i === active ? 'bg-ck-soft' : ''}`}
              >
                <span className="min-w-0 flex-1 truncate">{text}</span>
                {v === value ? (
                  <CheckoutIcon name="check" className="size-4 shrink-0 text-ck-accent-lift" />
                ) : null}
              </div>
            ))}
            {shown.length === 0 ? (
              <p className="px-2.5 py-3 text-[0.875rem] text-ck-muted">{content.empty}</p>
            ) : null}
          </div>
        </div>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          className="flex items-start gap-1.5 text-[0.8125rem] leading-snug text-ck-danger"
        >
          <CheckoutIcon name="alert" className="mt-px! size-3.5" />
          {error}
        </p>
      ) : null}
    </div>
  )
}
