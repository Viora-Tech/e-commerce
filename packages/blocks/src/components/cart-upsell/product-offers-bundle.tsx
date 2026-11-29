'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import { MUTED_TEXT, PRIMARY_BUTTON, SAVE_TEXT } from './cart-upsell-styles'
import type { ProductBundleData } from './offer-types'

type ProductOffersBundleProps = {
  bundle: ProductBundleData
  pending: boolean
  onAdd: (variantIds: string[]) => void
}

const copy = cartUpsellDrawerContent.offers

/**
 * Frequently bought together: this product and its picks with a tick each (all ticked to
 * start), the total, and the bundle price with every item. The price and saving are the
 * server's, from the combo deal checkout applies.
 */
export default function ProductOffersBundle({ bundle, pending, onAdd }: ProductOffersBundleProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())

  // Event handlers
  const handleToggle = (variantId: string) =>
    setOff((s) => {
      const next = new Set(s)
      if (next.has(variantId)) next.delete(variantId)
      else next.add(variantId)
      return next
    })

  // Render logic
  const picked = bundle.items.filter((i) => !off.has(i.variantId))
  const all = picked.length === bundle.items.length
  const pickedTotal = picked.reduce((n, i) => n + i.unitPricePaise, 0)
  return (
    <section className="flex flex-col gap-3 rounded-(--cu-radius) border border-(--cu-line) bg-(--cu-bg) p-4 text-(--cu-ink)">
      <h3 className="m-0 text-[0.9375rem]! font-semibold! normal-case! tracking-normal! text-(--cu-ink)!">
        {bundle.title}
      </h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {bundle.items.map((i) => (
          <li key={i.variantId} className="flex items-center gap-3">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-(--cu-accent)"
              checked={!off.has(i.variantId)}
              disabled={i.main || pending}
              aria-label={copy.pick(i.title)}
              onChange={() => handleToggle(i.variantId)}
            />
            <span className="block size-12 shrink-0 overflow-hidden rounded-[calc(var(--cu-radius)*0.75)] bg-(--cu-line)">
              {i.imageUrl ? (
                <img src={i.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
              ) : null}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[0.8125rem] font-medium">
                {i.main ? `${copy.thisItem}: ` : ''}
                {i.title}
              </span>
              {i.variantTitle ? <span className={MUTED_TEXT}>{i.variantTitle}</span> : null}
            </span>
            <span className="text-[0.8125rem] tabular-nums">{formatPaise(i.unitPricePaise)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline justify-between gap-3 border-t border-(--cu-line) pt-3">
        <span className={MUTED_TEXT}>{copy.total}</span>
        <span className="flex items-baseline gap-2">
          {all && bundle.savingPaise > 0 ? (
            <>
              <s className={`${MUTED_TEXT} tabular-nums`}>{formatPaise(bundle.totalPaise)}</s>
              <span className="text-[0.9375rem] font-semibold tabular-nums">
                {formatPaise(bundle.bundlePaise)}
              </span>
            </>
          ) : (
            <span className="text-[0.9375rem] font-semibold tabular-nums">
              {formatPaise(pickedTotal)}
            </span>
          )}
        </span>
      </div>
      {bundle.savingPaise > 0 ? (
        <p className={`${all ? SAVE_TEXT : MUTED_TEXT} m-0`}>
          {all ? copy.save(formatPaise(bundle.savingPaise)) : copy.bundleNote}
        </p>
      ) : null}
      <button
        type="button"
        className={PRIMARY_BUTTON}
        disabled={pending || picked.length === 0}
        onClick={() => onAdd(picked.map((i) => i.variantId))}
      >
        {all ? copy.addAll(picked.length) : copy.addSelected}
      </button>
    </section>
  )
}
