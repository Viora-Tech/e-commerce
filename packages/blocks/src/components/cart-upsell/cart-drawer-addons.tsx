'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { ERROR_TEXT, MUTED_TEXT } from './cart-upsell-styles'
import type { DrawerAddon, DrawerRefusal } from './cart-upsell-types'

type CartDrawerAddonsProps = {
  addons: DrawerAddon[]
  pending: boolean
  onAdd: (variantId: string) => void
  onRemove: (lineId: string) => void
  /** The last add the cart refused: its reason shows by the button pressed. */
  refused?: DrawerRefusal | null | undefined
}

/**
 * Opt-in extras (shipping protection, gift wrap): a tick box each, never ticked for the
 * shopper, with its price and what it covers in plain words. Ticking adds the item as a normal
 * line at its own price; unticking removes it.
 */
export default function CartDrawerAddons({
  addons,
  pending,
  onAdd,
  onRemove,
  refused,
}: CartDrawerAddonsProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Early returns
  if (addons.length === 0) return null

  // Render logic
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 border-t border-(--cu-line) px-4 py-3">
      <legend className="sr-only">{copy.addonsTitle}</legend>
      {addons.map((a) => {
        const on = a.lineId !== null
        return (
          <label
            key={a.id}
            className={`flex cursor-pointer items-start gap-3 rounded-(--cu-radius) border border-(--cu-line) p-3 ${
              !a.available && !on ? 'cursor-default opacity-60' : ''
            }`}
          >
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-(--cu-accent)"
              checked={on}
              disabled={pending || (!a.available && !on)}
              aria-label={copy.addonAdd(a.title, formatPaise(a.pricePaise))}
              onChange={() => (a.lineId ? onRemove(a.lineId) : onAdd(a.variantId))}
            />
            {a.kind === 'protection' ? (
              <span className="mt-0.5 text-(--cu-muted)">
                <Icon name="shield" size={16} />
              </span>
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-2 text-[0.8125rem] font-medium text-(--cu-ink)">
                <span>{a.title}</span>
                <span className="tabular-nums">{formatPaise(a.pricePaise)}</span>
              </span>
              {a.description ? <span className={MUTED_TEXT}>{a.description}</span> : null}
              {refused?.variantId === a.variantId ? (
                <span className={ERROR_TEXT} role="alert">
                  {refused.text}
                </span>
              ) : null}
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}
