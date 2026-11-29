'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import { MUTED_TEXT, PRIMARY_BUTTON, SAVE_TEXT } from './cart-upsell-styles'
import type { QuantityBreakData } from './offer-types'

type ProductOffersBreaksProps = {
  breaks: QuantityBreakData
  pending: boolean
  onAdd: (variantId: string, quantity: number) => void
}

const copy = cartUpsellDrawerContent.offers

/** The tier a shopper starts on: the "Most popular" one, else the first. */
const startIndex = (b: QuantityBreakData): number => {
  const tiers = b.variants[0]?.tiers ?? []
  const popular = tiers.findIndex((t) => t.popular)
  return popular >= 0 ? popular : 0
}

/**
 * Quantity breaks (volume deal bars): one radio card per tier with its price for that many,
 * the full price struck through and the saving, a "Most popular" badge, an option select when
 * the product has several, and one Add to cart for the chosen tier. Prices are the server's.
 */
export default function ProductOffersBreaks({ breaks, pending, onAdd }: ProductOffersBreaksProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const [variantId, setVariantId] = useState(breaks.variants[0]?.id ?? '')
  const [index, setIndex] = useState(() => startIndex(breaks))

  // Helpers
  const v = breaks.variants.find((x) => x.id === variantId) ?? breaks.variants[0]
  const chosen = v ? (v.tiers[index] ?? v.tiers[0]) : undefined

  // Early returns
  if (!v) return null

  // Render logic

  return (
    <section className="flex flex-col gap-3 rounded-(--cu-radius) border border-(--cu-line) bg-(--cu-bg) p-4 text-(--cu-ink)">
      <h3 className="m-0 text-[0.9375rem]! font-semibold! normal-case! tracking-normal! text-(--cu-ink)!">
        {breaks.title}
      </h3>
      {breaks.variants.length > 1 ? (
        <select
          aria-label={copy.variant}
          value={v.id}
          onChange={(e) => setVariantId(e.target.value)}
          className="h-9 rounded-[calc(var(--cu-radius)*0.75)] border border-(--cu-line) bg-(--cu-bg) px-2 text-[0.8125rem] text-(--cu-ink)"
        >
          {breaks.variants.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title}
            </option>
          ))}
        </select>
      ) : null}
      <div role="radiogroup" aria-label={breaks.title} className="flex flex-col gap-2">
        {v.tiers.map((t, i) => {
          const on = i === index
          const save = t.fullPaise - t.pricePaise
          return (
            <label
              key={t.quantity}
              className={`relative flex cursor-pointer items-center gap-3 rounded-(--cu-radius) border p-3 transition-[border-color] duration-150 ${
                on ? 'border-(--cu-accent) border-2' : 'border-(--cu-line)'
              }`}
            >
              <input
                type="radio"
                name={`cu-break-${breaks.id}`}
                className="size-4 shrink-0 accent-(--cu-accent)"
                checked={on}
                onChange={() => setIndex(i)}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[0.875rem] font-semibold">{t.label}</span>
                {t.quantity > 1 ? (
                  <span className={MUTED_TEXT}>
                    {copy.each(formatPaise(Math.round(t.pricePaise / t.quantity)))}
                  </span>
                ) : null}
              </span>
              <span className="flex flex-col items-end gap-0.5">
                <span className="text-[0.875rem] font-semibold tabular-nums">
                  {formatPaise(t.pricePaise)}
                </span>
                {save > 0 ? (
                  <s className={`${MUTED_TEXT} tabular-nums`}>{formatPaise(t.fullPaise)}</s>
                ) : null}
              </span>
              {t.popular ? (
                <span className="absolute -top-2.5 right-3 rounded-full bg-(--cu-accent) px-2 py-0.5 text-[0.6875rem] font-semibold text-(--cu-accent-ink)">
                  {copy.popular}
                </span>
              ) : null}
              {save > 0 && on ? (
                <span className="sr-only">{copy.save(formatPaise(save))}</span>
              ) : null}
            </label>
          )
        })}
      </div>
      {chosen && chosen.fullPaise > chosen.pricePaise ? (
        <p className={`${SAVE_TEXT} m-0`}>
          {copy.save(formatPaise(chosen.fullPaise - chosen.pricePaise))}
        </p>
      ) : null}
      <button
        type="button"
        className={PRIMARY_BUTTON}
        disabled={pending || !chosen}
        onClick={() => chosen && onAdd(v.id, chosen.quantity)}
      >
        {copy.addToCart}
      </button>
    </section>
  )
}
