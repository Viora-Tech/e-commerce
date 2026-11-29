'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { ICON_BUTTON, MUTED_TEXT, SMALL_BUTTON } from './cart-upsell-styles'
import type { DrawerLook, DrawerUpsell } from './cart-upsell-types'

type CartDrawerUpsellsProps = {
  upsells: DrawerUpsell[]
  title: string
  look: DrawerLook['upsells']
  pending: boolean
  onAdd: (variantId: string, source: 'upsell') => void
  /** Beside the drawer: a column of cards with no carousel. */
  side?: boolean | undefined
}

/** The first variant a shopper can buy, else the first. */
const firstAvailable = (u: DrawerUpsell) => u.variants.find((v) => v.available) ?? u.variants[0]

/**
 * "Goes well with": upsell cards as a one-at-a-time carousel with arrows, or a list. Each card
 * has its variant select (when there are several) and a one-tap Add.
 */
export default function CartDrawerUpsells({
  upsells,
  title,
  look,
  pending,
  onAdd,
  side,
}: CartDrawerUpsellsProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<Record<string, string>>({})

  // Helpers
  const variantOf = (u: DrawerUpsell) =>
    u.variants.find((v) => v.id === picked[u.productId]) ?? firstAvailable(u)

  // Event handlers
  const handlePrev = () => setIndex((i) => (i - 1 + upsells.length) % upsells.length)
  const handleNext = () => setIndex((i) => (i + 1) % upsells.length)

  // Early returns
  if (upsells.length === 0) return null

  // Render logic
  const carousel = !side && look.layout === 'carousel' && upsells.length > 1
  const shown = carousel ? [upsells[index % upsells.length] as DrawerUpsell] : upsells

  return (
    <div className={`flex flex-col gap-3 px-5 py-4 ${side ? '' : 'border-t border-(--cu-line)'}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[0.875rem]! font-semibold! normal-case! tracking-normal! text-(--cu-ink)!">
          {title}
        </h3>
        {carousel ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={ICON_BUTTON}
              aria-label={copy.previous}
              onClick={handlePrev}
            >
              <span className="rotate-180">
                <Icon name="arrow-right" size={14} />
              </span>
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              aria-label={copy.next}
              onClick={handleNext}
            >
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        ) : null}
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {shown.map((u) => {
          const v = variantOf(u)
          return (
            <li
              key={u.productId}
              className="flex items-center gap-3 rounded-(--cu-radius) border border-(--cu-line) p-2.5"
            >
              <a
                href={`/products/${u.handle}`}
                className="block size-14 shrink-0 overflow-hidden rounded-[calc(var(--cu-radius)*0.75)] bg-(--cu-line)"
              >
                {u.imageUrl ? (
                  <img src={u.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
                ) : null}
              </a>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <a
                  href={`/products/${u.handle}`}
                  className="truncate text-[0.8125rem]! font-medium! text-(--cu-ink)! no-underline!"
                >
                  {u.title}
                </a>
                {look.showRating && u.rating && u.rating.count > 0 ? (
                  <span className={`${MUTED_TEXT} flex items-center gap-1 text-[0.75rem]!`}>
                    <span className="text-(--cu-ink)" aria-hidden="true">
                      <Icon name="star" size={12} />
                    </span>
                    <span className="tabular-nums" aria-hidden="true">
                      {u.rating.value.toFixed(1)} ({u.rating.count})
                    </span>
                    <span className="sr-only">{copy.rating(u.rating.value, u.rating.count)}</span>
                  </span>
                ) : null}
                <div className="flex items-baseline gap-1.5">
                  {v ? (
                    <span className="text-[0.8125rem] font-semibold tabular-nums text-(--cu-ink)">
                      {formatPaise(v.pricePaise)}
                    </span>
                  ) : null}
                  {u.compareAtPaise && v && u.compareAtPaise > v.pricePaise ? (
                    <s className={`${MUTED_TEXT} tabular-nums`}>{formatPaise(u.compareAtPaise)}</s>
                  ) : null}
                </div>
                {u.variants.length > 1 ? (
                  <select
                    aria-label={copy.variant(u.title)}
                    value={v?.id}
                    onChange={(e) => setPicked((p) => ({ ...p, [u.productId]: e.target.value }))}
                    className="h-7 max-w-full truncate rounded-[calc(var(--cu-radius)*0.75)] border border-(--cu-line) bg-(--cu-bg) px-1.5 text-[0.75rem] text-(--cu-ink)"
                  >
                    {u.variants.map((o) => (
                      <option key={o.id} value={o.id} disabled={!o.available}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
              <button
                type="button"
                className={SMALL_BUTTON}
                disabled={pending || !v?.available}
                onClick={() => v && onAdd(v.id, 'upsell')}
              >
                {look.buttonText}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
