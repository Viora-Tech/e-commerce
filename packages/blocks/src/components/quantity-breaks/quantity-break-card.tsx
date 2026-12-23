'use client'

import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { CARD } from './break-styles'

/** One tier as words: every amount already formatted the way the page shows prices. */
export type BreakCardView = {
  quantity: number
  title: string
  pill: string | null
  /** "Rs. 2,249 each · you save Rs. 500". */
  line: string | null
  price: string
  was: string | null
  badge: string | null
  /** "Sold out", "Only 2 left": the tier cannot be picked. */
  unavailable: string | null
}

type QuantityBreakCardProps = {
  card: BreakCardView
  group: string
  picked: boolean
  onPick: () => void
  /** A tag on the card's left edge, e.g. "FREE GIFT" on a tier with a gift. */
  tag?: string | null | undefined
  /** The item pickers, in the picked tier only. */
  children?: React.ReactNode
}

/** One tier: a radio with the number of items, its name and saving, the price and the usual one. */
export default function QuantityBreakCard({
  card,
  group,
  picked,
  onPick,
  tag,
  children,
}: QuantityBreakCardProps) {
  // Render logic
  const off = card.unavailable !== null

  return (
    <div
      className={`${CARD.box} ${picked ? CARD.picked : CARD.idle} ${off ? CARD.off : ''} has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-(--qb-accent)`}
      data-picked={picked || undefined}
    >
      {card.badge ? <span className={CARD.badge}>{card.badge}</span> : null}
      {tag ? <span className={`${CARD.badge} right-auto! left-3 uppercase`}>{tag}</span> : null}
      <label className={`${CARD.row} ${off ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
        <input
          type="radio"
          name={group}
          value={card.quantity}
          checked={picked}
          disabled={off}
          onChange={onPick}
          className="absolute! m-0! size-px! opacity-0!"
        />
        <span className={CARD.radio} aria-hidden="true" />
        <span className={CARD.count} aria-hidden="true">
          ×{card.quantity}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={CARD.title}>{card.title}</span>
            {card.pill ? <span className={CARD.pill}>{card.pill}</span> : null}
          </span>
          {off || card.line ? (
            <span className={CARD.sub}>{card.unavailable ?? card.line}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className={CARD.price}>{card.price}</span>
          {card.was ? (
            <s className={CARD.was}>
              <span className="sr-only">{copy.wasPrice} </span>
              {card.was}
            </s>
          ) : null}
        </span>
      </label>
      {children}
    </div>
  )
}
