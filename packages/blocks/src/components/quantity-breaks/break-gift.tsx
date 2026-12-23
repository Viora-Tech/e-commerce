'use client'

import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { CARD } from './break-styles'
import type { GiftView } from './use-break-extras'

type BreakGiftProps = {
  gift: GiftView
  onPick: (variantId: string) => void
}

/**
 * One tier's free gift (Figma "Quantity breaks · phase 2", product page): the gift, "Free" with
 * what it is worth struck through, and on the picked tier its colour or size (in-stock ones only).
 * With none in stock it says so; the tier's price still works.
 */
export default function BreakGift({ gift, onPick }: BreakGiftProps) {
  // Render logic
  const many = gift.given && gift.variants.length > 1
  return (
    <div className="mx-4! mb-3.5! flex flex-col gap-2 rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-accent)_10%,var(--qb-bg))] p-2.5 min-[22rem]:ml-12!">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-[0.375rem] bg-(--qb-accent) text-(--qb-accent-ink)">
          <GiftIcon />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[0.8125rem] leading-snug font-semibold">{gift.title}</span>
          <span className={CARD.sub}>{gift.out ? copy.gift.outOfStock : gift.line}</span>
        </span>
        {gift.out ? null : (
          <span className="flex shrink-0 flex-col items-end">
            <span className="text-[0.8125rem] leading-snug font-bold text-(--qb-save) uppercase">
              {copy.gift.free}
            </span>
            <s className={CARD.was}>
              <span className="sr-only">{copy.wasPrice} </span>
              {gift.worth}
            </s>
          </span>
        )}
      </div>
      {many ? (
        // plain-element-ok: the tier cards' own selects, as the item pickers (`quantity-break-items`).
        <select
          className={CARD.select}
          aria-label={copy.gift.pick(gift.title)}
          value={gift.picked ?? ''}
          onChange={(e) => onPick(e.target.value)}
        >
          {gift.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  )
}

/** The gift icon: a small wrapped box. */
function GiftIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-5"
      fill="none"
      stroke="currentColor"
    >
      <path
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z"
      />
    </svg>
  )
}
