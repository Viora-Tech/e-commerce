'use client'

import { formatInZone } from '@commerce/dates'
import { useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import CartDrawerSelect from './cart-drawer-select'
import { CHIP, ERROR_TEXT, MUTED_TEXT, SAVE_TEXT, SMALL_BUTTON } from './cart-upsell-styles'
import type { DrawerData, DrawerLook, DrawerRefusal, DrawerUpsell } from './cart-upsell-types'

type CartDrawerUpsellsProps = {
  upsells: DrawerUpsell[]
  title: string
  look: DrawerLook['upsells']
  pending: boolean
  onAdd: (variantId: string, source: 'upsell') => void
  /** Beside the drawer: a column of cards with no carousel. */
  side?: boolean | undefined
  /** `compact`: smaller pictures, no option select; `large`: bigger pictures (Upsell first). */
  size?: 'compact' | 'large' | undefined
  /**
   * The option select under the price when a product has several variants (default on). Off
   * for the empty cart's picks: one slim row, and Add puts in the first variant in stock.
   */
  options?: boolean | undefined
  /** The last add the cart refused: its reason shows by the button pressed. */
  refused?: DrawerRefusal | null | undefined
  /** "Close the gap": the heading becomes `look.gapTitle` with the amount and reward. */
  gap?: DrawerData['upsellGap']
}

/** The carousel's small arrows, beside the heading. */
const ARROW =
  'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--cu-line)! bg-(--cu-bg)! p-0! text-(--cu-ink)! shadow-none! hover:border-(--cu-muted)!'

/** The first variant in stock, else the first on pre-order, else the first. */
const firstAvailable = (u: DrawerUpsell) =>
  u.variants.find((v) => v.available && !v.preorder) ??
  u.variants.find((v) => v.available) ??
  u.variants[0]

/** What a pre-order card says under its price: when it ships, else the shop's own note. */
const preorderLine = (p: DrawerUpsell['variants'][number]['preorder']): string | null =>
  p?.shipDate ? copy.shipsOn(formatInZone(p.shipDate, { dateStyle: 'medium' })) : (p?.note ?? null)

/**
 * "You may also like": a small heading (with small arrows on its right in the carousel), then
 * slim cards, one per row: a small picture, the title, rating and prices (the option select under
 * them when there are several), and a small Add on the right. Upsell-first draws bigger pictures.
 */
export default function CartDrawerUpsells({
  upsells,
  title,
  look,
  pending,
  onAdd,
  side,
  size,
  options = true,
  refused,
  gap,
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
  const image = size === 'compact' ? 'size-12' : size === 'large' ? 'size-20' : 'size-14'
  const heading =
    gap && look.gapTitle
      ? look.gapTitle
          .replaceAll('{remaining}', formatPaise(gap.remainingPaise))
          .replaceAll('{reward}', gap.reward)
      : title

  return (
    <div className={`flex flex-col gap-2 px-4 ${side ? 'py-4' : 'pt-3 pb-4'}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[0.875rem]! font-semibold! normal-case! tracking-normal! text-(--cu-ink)!">
          {heading}
        </h3>
        {carousel ? (
          <div className="flex items-center gap-1.5">
            <button type="button" className={ARROW} aria-label={copy.previous} onClick={handlePrev}>
              <span className="rotate-90">
                <Icon name="chevron-down" size={12} />
              </span>
            </button>
            <button type="button" className={ARROW} aria-label={copy.next} onClick={handleNext}>
              <span className="-rotate-90">
                <Icon name="chevron-down" size={12} />
              </span>
            </button>
          </div>
        ) : null}
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((u) => {
          const v = variantOf(u)
          const ships = preorderLine(v?.preorder)
          return (
            <li
              key={u.productId}
              className="flex items-center gap-3 rounded-(--cu-radius) bg-(--cu-surface) p-2"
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
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <a
                  href={`/products/${u.handle}`}
                  className="truncate text-[0.8125rem]! font-semibold! leading-snug! text-(--cu-ink)! no-underline!"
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
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[0.8125rem] tabular-nums">
                  {u.compareAtPaise && v && u.compareAtPaise > v.pricePaise ? (
                    <s className="text-(--cu-muted)">{formatPaise(u.compareAtPaise)}</s>
                  ) : null}
                  {v ? (
                    <span className="font-medium text-(--cu-ink)">{formatPaise(v.pricePaise)}</span>
                  ) : null}
                  {v?.preorder ? <span className={CHIP}>{copy.preorder}</span> : null}
                </div>
                {v?.lessPaise ? (
                  <p className={`${SAVE_TEXT} m-0`}>{copy.addLess(formatPaise(v.lessPaise))}</p>
                ) : null}
                {ships ? (
                  <p className="m-0 line-clamp-2 text-[0.75rem] leading-snug text-(--cu-muted)">
                    {ships}
                  </p>
                ) : null}
                {refused && u.variants.some((o) => o.id === refused.variantId) ? (
                  <p className={ERROR_TEXT} role="alert">
                    {refused.text}
                  </p>
                ) : null}
                {options && size !== 'compact' && u.variants.length > 1 ? (
                  <span className="mt-1">
                    <CartDrawerSelect
                      label={copy.variant(u.title)}
                      value={v?.id}
                      onChange={(id) => setPicked((p) => ({ ...p, [u.productId]: id }))}
                      options={u.variants.map((o) => ({
                        id: o.id,
                        title: o.preorder ? copy.preorderOption(o.title) : o.title,
                        disabled: !o.available,
                      }))}
                    />
                  </span>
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
