'use client'

import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { CARD } from './break-styles'
import type { BreakProduct, BreakVariant } from './break-types'

type QuantityBreakItemsProps = {
  product: BreakProduct
  picks: readonly BreakVariant[]
  /** Item `index`'s option `optionId` became `valueId`. */
  onOption: (index: number, optionId: string, valueId: string) => void
}

/** "colour and size" for the line above the pickers. */
const optionNames = (product: BreakProduct) =>
  product.options
    .map((o) => o.name.toLowerCase())
    .join(', ')
    .replace(/, ([^,]*)$/, `${copy.and}$1`)

/**
 * The size and colour of each item in the picked tier: "#1" and one list per option. A value with
 * nothing left to sell is listed as sold out and cannot be picked.
 */
export default function QuantityBreakItems({ product, picks, onOption }: QuantityBreakItemsProps) {
  // Helpers
  const sells = (valueId: string) =>
    product.variants.some((v) => v.purchasable && v.optionValueIds.includes(valueId))

  // Render logic
  const many = product.options.length > 2
  return (
    <div className="@container flex flex-col gap-2 px-4 pb-3.5 min-[22rem]:pl-12">
      <p className={`m-0! ${CARD.sub}`}>{copy.pick(optionNames(product))}</p>
      {picks.map((pick, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: item 1 is item 1 whatever is picked on it.
        <div key={i} className={`flex items-center gap-2 ${many ? '@max-sm:flex-wrap' : ''}`}>
          <span className={`w-5 shrink-0 tabular-nums ${CARD.sub}`} aria-hidden="true">
            #{i + 1}
          </span>
          {product.options.map((o) => (
            <select
              key={o.id}
              // A narrow card has no room for three beside each other: the first takes its own row.
              className={`${CARD.select} ${many ? 'nth-[2]:grow-[1.8] @max-sm:nth-[2]:basis-[calc(100%-1.75rem)] @max-sm:nth-[3]:ml-7!' : ''}`}
              aria-label={copy.optionOf(o.name, i + 1)}
              value={o.values.find((v) => pick.optionValueIds.includes(v.id))?.id ?? ''}
              onChange={(e) => onOption(i, o.id, e.target.value)}
            >
              {o.values.map((v) => (
                <option key={v.id} value={v.id} disabled={!sells(v.id)}>
                  {sells(v.id) ? v.value : `${v.value} (${copy.soldOut.toLowerCase()})`}
                </option>
              ))}
            </select>
          ))}
        </div>
      ))}
    </div>
  )
}
