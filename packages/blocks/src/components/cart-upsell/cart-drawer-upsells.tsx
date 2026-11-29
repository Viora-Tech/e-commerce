'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import CartDrawerSelect from './cart-drawer-select'
import { MUTED_TEXT, SMALL_BUTTON } from './cart-upsell-styles'
import type { DrawerLook, DrawerUpsell } from './cart-upsell-types'

type CartDrawerUpsellsProps = {
  upsells: DrawerUpsell[]
  title: string
  look: DrawerLook['upsells']
  pending: boolean
  onAdd: (variantId: string, source: 'upsell') => void
  /** Beside the drawer: a column of cards with no carousel. */
  side?: boolean | undefined
  /** `compact`: one-line rows; `large`: bigger cards (Upsell-first); else Upcart's cards. */
  size?: 'compact' | 'large' | undefined
}

/** The carousel's side arrows. */
const ARROW =
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full! border-0! bg-transparent! p-0! text-(--cu-muted)! shadow-none! hover:text-(--cu-ink)!'

/** The first variant a shopper can buy, else the first. */
const firstAvailable = (u: DrawerUpsell) => u.variants.find((v) => v.available) ?? u.variants[0]

/**
 * "Goes well with" (Upcart's "You'll love these"): a centred heading, then filled cards one at a
 * time with arrows at the sides, or a list. Each card has the picture, title, rating, prices, the
 * option select (when there are several) and a full-width Add; Compact draws one-line rows.
 */
export default function CartDrawerUpsells({
  upsells,
  title,
  look,
  pending,
  onAdd,
  side,
  size,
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
  const row = size === 'compact'
  const image = row ? 'size-12' : size === 'large' ? 'size-24' : 'size-18'

  return (
    <div className={`flex flex-col gap-3 px-5 ${side ? 'py-4' : 'py-5'}`}>
      <h3
        className={`m-0 font-semibold! normal-case! tracking-normal! text-(--cu-ink)! ${
          row ? 'text-[0.875rem]!' : 'text-center text-[1.125rem]!'
        }`}
      >
        {title}
      </h3>
      <div className="flex items-center gap-1">
        {carousel ? (
          <button
            type="button"
            className={`${ARROW} -ml-3`}
            aria-label={copy.previous}
            onClick={handlePrev}
          >
            <span className="rotate-90">
              <Icon name="chevron-down" size={14} />
            </span>
          </button>
        ) : null}
        <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-2.5 p-0">
          {shown.map((u) => {
            const v = variantOf(u)
            return (
              <li
                key={u.productId}
                className={`flex gap-3 rounded-(--cu-radius) bg-(--cu-surface) ${
                  row ? 'items-center p-2' : 'items-start p-3'
                }`}
              >
                <a
                  href={`/products/${u.handle}`}
                  className={`block shrink-0 overflow-hidden rounded-[calc(var(--cu-radius)*0.75)] bg-(--cu-bg) ${image}`}
                >
                  {u.imageUrl ? (
                    <img
                      src={u.imageUrl}
                      alt=""
                      loading="lazy"
                      className="size-full object-contain"
                    />
                  ) : null}
                </a>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <a
                    href={`/products/${u.handle}`}
                    className="truncate text-[0.8125rem]! font-semibold! text-(--cu-ink)! no-underline!"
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
                  <div className="flex items-baseline gap-1.5 text-[0.8125rem] tabular-nums">
                    {u.compareAtPaise && v && u.compareAtPaise > v.pricePaise ? (
                      <s className="text-(--cu-muted)">{formatPaise(u.compareAtPaise)}</s>
                    ) : null}
                    {v ? (
                      <span className="font-medium text-(--cu-ink)">
                        {formatPaise(v.pricePaise)}
                      </span>
                    ) : null}
                  </div>
                  {!row && u.variants.length > 1 ? (
                    <CartDrawerSelect
                      block
                      label={copy.variant(u.title)}
                      value={v?.id}
                      onChange={(id) => setPicked((p) => ({ ...p, [u.productId]: id }))}
                      options={u.variants.map((o) => ({
                        id: o.id,
                        title: o.title,
                        disabled: !o.available,
                      }))}
                    />
                  ) : null}
                  {row ? null : (
                    <button
                      type="button"
                      className={`${SMALL_BUTTON} mt-1 w-full`}
                      disabled={pending || !v?.available}
                      onClick={() => v && onAdd(v.id, 'upsell')}
                    >
                      {look.buttonText}
                    </button>
                  )}
                </div>
                {row ? (
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={pending || !v?.available}
                    onClick={() => v && onAdd(v.id, 'upsell')}
                  >
                    {look.buttonText}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
        {carousel ? (
          <button
            type="button"
            className={`${ARROW} -mr-3`}
            aria-label={copy.next}
            onClick={handleNext}
          >
            <span className="-rotate-90">
              <Icon name="chevron-down" size={14} />
            </span>
          </button>
        ) : null}
      </div>
    </div>
  )
}
