'use client'

import { useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { HelpContent } from '@/data/help'
import { CK_CARD, CK_INPUT } from '@/lib/checkout-classes'
import { type FaqItem, filterFaqs } from '@/lib/help-faq-filter'
import HelpFaqItem from './help-faq-item'

type HelpFaqProps = {
  items: FaqItem[]
  /** Topic chips in order; none shown with fewer than two. */
  topics: string[]
  copy: HelpContent['faq']
}

const CHIP =
  'inline-flex min-h-9 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full! border! px-3.5 text-[0.8125rem]! font-medium! outline-none touch-manipulation transition-colors duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none'
const CHIP_ON = `${CHIP} border-ck-ink! bg-ck-ink! text-ck-canvas!`
const CHIP_OFF = `${CHIP} border-ck-line! bg-transparent! text-ck-ink! hover:border-ck-muted!`

const foundText = (copy: HelpContent['faq'], n: number) =>
  n === 1 ? copy.foundOne : copy.found.replace('{n}', String(n))

/**
 * The FAQ tab (Figma 1442:16383): topic chips, a search box that filters as the shopper types
 * (all words, any order) and the questions in one card. The list changes at once; a hidden line
 * reads out how many questions are left.
 */
export default function HelpFaq({ items, topics, copy }: HelpFaqProps) {
  // Hooks
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState<string | null>(null)

  // Event handlers
  const handleClear = () => setQuery('')

  // Render logic
  const shown = filterFaqs(items, query, topic)
  const filtered = query.trim() !== '' || topic !== null

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {topics.length > 1 ? (
        <fieldset className="-mx-1 flex min-w-0 gap-2 overflow-x-auto border-0 px-1 py-0.5 [scrollbar-width:none]">
          <legend className="sr-only">{copy.topicsLabel}</legend>
          {[null, ...topics].map((t) => (
            <button
              key={t ?? 'all'}
              type="button"
              aria-pressed={topic === t}
              onClick={() => setTopic(t)}
              className={topic === t ? CHIP_ON : CHIP_OFF}
            >
              {t ?? copy.all}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div className="relative">
        <CheckoutIcon
          name="search"
          className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-ck-muted"
        />
        <label htmlFor="help-search" className="sr-only">
          {copy.search}
        </label>
        <input
          id="help-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.search}
          autoComplete="off"
          enterKeyHint="search"
          className={`${CK_INPUT} h-11 pr-11! pl-10! [&::-webkit-search-cancel-button]:hidden`}
        />
        {query ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label={copy.clear}
            className="absolute top-1/2 right-0.5 flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-ck bg-transparent! text-ck-muted! outline-none hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
          >
            <CheckoutIcon name="plus" className="size-4 rotate-45" />
          </button>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {filtered ? foundText(copy, shown.length) : ''}
      </p>
      <div className={`${CK_CARD} px-4 py-1`}>
        {shown.length === 0 ? (
          <div className="flex flex-col gap-1 py-6 text-center">
            <p className="text-[0.9375rem] font-medium text-ck-ink">{copy.none}</p>
            <p className="text-[0.8125rem] text-ck-muted">{copy.noneHint}</p>
          </div>
        ) : (
          shown.map((item, i) => (
            <HelpFaqItem key={item.id} item={item} defaultOpen={i === 0 && !filtered} />
          ))
        )}
      </div>
    </div>
  )
}
