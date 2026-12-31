'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import CartDrawerSelect from './cart-drawer-select'
import { CHIP, ICON_BUTTON, MUTED_TEXT, SAVE_TEXT } from './cart-upsell-styles'
import type { DrawerLine, DrawerLook } from './cart-upsell-types'

type CartDrawerLineProps = {
  line: DrawerLine
  options: DrawerLook['lineItems']
  pending: boolean
  /** The Compact layout: a smaller picture and tighter rows. */
  compact?: boolean | undefined
  onQuantity: (lineId: string, quantity: number) => void
  onSwapVariant: (lineId: string, variantId: string) => void
}

/** The stepper's square buttons (Upcart's `- 1 +`). */
const STEP =
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-none! border-0! bg-transparent! p-0! text-(--cu-ink)! shadow-none! hover:bg-(--cu-surface)! disabled:cursor-default disabled:opacity-40'

/**
 * One cart line (Upcart's): the picture, the title with a bin on the right, the option (an
 * inline select when it can switch, keeping the quantity), the struck compare-at price and the
 * price, "(Save ₹X)" in the savings colour, then the stepper.
 */
export default function CartDrawerLine({
  line,
  options,
  pending,
  compact,
  onQuantity,
  onSwapVariant,
}: CartDrawerLineProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Event handlers
  const handleVariant = (variantId: string) => {
    if (variantId !== line.variantId) onSwapVariant(line.id, variantId)
  }

  // Render logic
  const compareLine =
    options.compareAt && line.compareAtPaise !== null ? line.compareAtPaise * line.quantity : null
  const saved = compareLine !== null ? compareLine - line.linePaise : 0
  // The automatic gift always offers its variants: the shopper picks the one they want.
  const canSwitch = (options.variantSwitch || line.gift === true) && line.variants.length > 1
  const href = `/products/${line.handle}`

  return (
    <li
      data-cu-line={line.variantId}
      className={`flex gap-3 border-b border-(--cu-line) last:border-b-0 ${compact ? 'py-2.5' : 'py-3.5'}`}
    >
      <a
        href={href}
        data-cu-thumb=""
        className={`block shrink-0 overflow-hidden rounded-[calc(var(--cu-radius)*0.75)] ${compact ? 'size-12' : 'size-16'}`}
      >
        {line.imageUrl ? (
          <img src={line.imageUrl} alt="" loading="lazy" className="size-full object-contain" />
        ) : (
          <span className="block size-full bg-(--cu-surface)" />
        )}
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-start justify-between gap-2">
          <a
            href={href}
            className="line-clamp-2 text-[0.8125rem]! font-semibold! leading-snug! text-(--cu-ink)! no-underline!"
          >
            {line.title}
          </a>
          <button
            type="button"
            className={`${ICON_BUTTON} -mt-1 -mr-1.5 size-7 text-(--cu-muted)!`}
            aria-label={copy.remove(line.title)}
            disabled={pending}
            onClick={() => onQuantity(line.id, 0)}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
        {canSwitch ? (
          <CartDrawerSelect
            label={copy.variant(line.title)}
            value={line.variantId}
            disabled={pending}
            onChange={handleVariant}
            options={line.variants.map((v) => ({
              id: v.id,
              title: v.title,
              disabled: !v.available && v.id !== line.variantId,
            }))}
          />
        ) : line.variantTitle ? (
          <p className={`${MUTED_TEXT} m-0`}>{line.variantTitle}</p>
        ) : null}
        <p className="m-0 flex flex-wrap items-baseline gap-x-1.5 text-[0.8125rem] tabular-nums">
          {!line.gift && compareLine !== null && saved > 0 ? (
            <s className="text-(--cu-muted)">{formatPaise(compareLine)}</s>
          ) : null}
          {line.gift ? (
            <>
              <s className="text-(--cu-muted)">{formatPaise(line.linePaise)}</s>
              <span className="font-medium text-(--cu-ink)">{copy.free}</span>
              <span className={CHIP}>{copy.freeGift}</span>
            </>
          ) : (
            <span className="font-medium text-(--cu-ink)">
              {line.priceText ?? formatPaise(line.linePaise)}
            </span>
          )}
          {!line.gift && options.lineSavings && saved > 0 ? (
            <span className={`${SAVE_TEXT} ${compact ? '' : 'basis-full'}`}>
              ({copy.save(formatPaise(saved))})
            </span>
          ) : null}
        </p>
        <div className="mt-1 inline-flex items-center self-start rounded-[calc(var(--cu-radius)*0.5)] border border-(--cu-line)">
          <button
            type="button"
            className={STEP}
            aria-label={copy.decrease(line.title)}
            disabled={pending}
            onClick={() => onQuantity(line.id, line.quantity - 1)}
          >
            <Icon name="minus" size={12} />
          </button>
          <span
            className="min-w-7 border-x border-(--cu-line) text-center text-[0.8125rem] leading-7 tabular-nums text-(--cu-ink)"
            aria-live="polite"
          >
            {line.quantity}
          </span>
          <button
            type="button"
            className={STEP}
            aria-label={copy.increase(line.title)}
            disabled={pending || line.quantity >= line.available}
            onClick={() => onQuantity(line.id, line.quantity + 1)}
          >
            <Icon name="plus" size={12} />
          </button>
        </div>
      </div>
    </li>
  )
}
