'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { ICON_BUTTON, MUTED_TEXT, SAVE_TEXT } from './cart-upsell-styles'
import type { DrawerLine, DrawerLook } from './cart-upsell-types'

type CartDrawerLineProps = {
  line: DrawerLine
  options: DrawerLook['lineItems']
  pending: boolean
  onQuantity: (lineId: string, quantity: number) => void
  onSwapVariant: (lineId: string, variantId: string) => void
}

/**
 * One cart line: image, title, the variant as an inline select (switching keeps the quantity),
 * the price with the compare-at price struck through and "Save ₹X", a stepper and remove.
 */
export default function CartDrawerLine({
  line,
  options,
  pending,
  onQuantity,
  onSwapVariant,
}: CartDrawerLineProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Event handlers
  const handleVariant = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value !== line.variantId) onSwapVariant(line.id, e.target.value)
  }

  // Render logic
  const compareLine =
    options.compareAt && line.compareAtPaise !== null ? line.compareAtPaise * line.quantity : null
  const saved = compareLine !== null ? compareLine - line.linePaise : 0
  const canSwitch = options.variantSwitch && line.variants.length > 1

  return (
    <li className="flex gap-3 border-b border-(--cu-line) py-4 last:border-b-0">
      <a
        href={`/products/${line.handle}`}
        className="block size-18 shrink-0 overflow-hidden rounded-[calc(var(--cu-radius)*0.75)] bg-(--cu-line)"
      >
        {line.imageUrl ? (
          <img src={line.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
        ) : null}
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <a
            href={`/products/${line.handle}`}
            className="line-clamp-2 text-[0.875rem]! font-medium! leading-snug! text-(--cu-ink)! no-underline!"
          >
            {line.title}
          </a>
          <button
            type="button"
            className={`${ICON_BUTTON} -mr-1.5 -mt-1 size-7`}
            aria-label={copy.remove(line.title)}
            disabled={pending}
            onClick={() => onQuantity(line.id, 0)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        {canSwitch ? (
          <select
            aria-label={copy.variant(line.title)}
            value={line.variantId}
            disabled={pending}
            onChange={handleVariant}
            className="h-8 max-w-full self-start truncate rounded-[calc(var(--cu-radius)*0.75)] border border-(--cu-line) bg-(--cu-bg) px-2 text-[0.8125rem] text-(--cu-ink)"
          >
            {line.variants.map((v) => (
              <option key={v.id} value={v.id} disabled={!v.available && v.id !== line.variantId}>
                {v.title}
              </option>
            ))}
          </select>
        ) : line.variantTitle ? (
          <p className={`${MUTED_TEXT} m-0`}>{line.variantTitle}</p>
        ) : null}
        <div className="mt-auto flex items-end justify-between gap-2">
          <div className="flex items-center rounded-full border border-(--cu-line)">
            <button
              type="button"
              className={ICON_BUTTON}
              aria-label={copy.decrease(line.title)}
              disabled={pending}
              onClick={() => onQuantity(line.id, line.quantity - 1)}
            >
              <Icon name="minus" size={12} />
            </button>
            <span
              className="min-w-6 text-center text-[0.8125rem] tabular-nums text-(--cu-ink)"
              aria-live="polite"
            >
              {line.quantity}
            </span>
            <button
              type="button"
              className={ICON_BUTTON}
              aria-label={copy.increase(line.title)}
              disabled={pending || line.quantity >= line.available}
              onClick={() => onQuantity(line.id, line.quantity + 1)}
            >
              <Icon name="plus" size={12} />
            </button>
          </div>
          <div className="flex flex-col items-end gap-0.5 text-right">
            {compareLine !== null && saved > 0 ? (
              <s className={`${MUTED_TEXT} tabular-nums`}>{formatPaise(compareLine)}</s>
            ) : null}
            <span className="text-[0.875rem] font-semibold tabular-nums text-(--cu-ink)">
              {formatPaise(line.linePaise)}
            </span>
            {options.lineSavings && saved > 0 ? (
              <span className={SAVE_TEXT}>{copy.save(formatPaise(saved))}</span>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  )
}
