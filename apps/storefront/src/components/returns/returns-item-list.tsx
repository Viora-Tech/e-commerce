'use client'

import { formatPaise } from '@commerce/blocks'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import ItemPicture from '@/components/account/item-picture'
import { returnsPageContent } from '@/data/returns-page'
import { CK_PICKED, CK_UNPICKED } from '@/lib/checkout-classes'
import { canPick, type ReturnsItem } from '@/lib/returns-choices'

type ReturnsItemListProps = {
  items: ReturnsItem[]
  picked: string[]
  onToggle: (lineId: string, on: boolean) => void
}

const copy = returnsPageContent.pick
/** The contract form's tick, in the checkout's accent. */
const TICK =
  'size-6 rounded-[0.375rem] border-ck-line-strong! bg-ck-field! after:-inset-3 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] data-checked:border-ck-accent-lift! data-checked:bg-ck-accent! data-checked:text-ck-accent-ink! [&_svg]:size-3.5'
const BADGE_GOOD = 'bg-ck-success-soft text-ck-success'
const BADGE_OFF = 'bg-ck-soft text-ck-muted'

/** Step 3 (Figma 1418:267): every item with its tick and what the shop allows for it. */
export default function ReturnsItemList({ items, picked, onToggle }: ReturnsItemListProps) {
  // Render logic
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => {
        const able = canPick(item)
        const on = picked.includes(item.lineId)
        const id = `returns-item-${item.lineId}`
        const detail = [item.variantTitle, formatPaise(item.pricePaise)].filter(Boolean).join(' · ')
        return (
          <li key={item.lineId}>
            <label
              htmlFor={id}
              className={`flex items-center gap-3.5 rounded-[calc(var(--ck-radius)*1.2)] border p-4 transition-[border-color,background-color] duration-150 motion-reduce:transition-none ${on ? CK_PICKED : CK_UNPICKED} ${able ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
            >
              <ItemPicture src={item.imageUrl} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[0.9375rem] font-semibold wrap-anywhere">{item.title}</span>
                <span className="text-[0.75rem] text-ck-muted">{detail}</span>
                <span
                  className={`w-fit rounded-full px-2.5 py-0.5 text-[0.6875rem] font-medium ${able ? BADGE_GOOD : BADGE_OFF}`}
                >
                  {copy.badges[item.badge]}
                </span>
              </span>
              <Checkbox
                id={id}
                checked={on}
                disabled={!able}
                onCheckedChange={(v) => onToggle(item.lineId, v === true)}
                className={TICK}
              />
            </label>
          </li>
        )
      })}
    </ul>
  )
}
