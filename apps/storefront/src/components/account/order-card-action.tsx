import Link from 'next/link'
import { accountOrdersContent } from '@/data/account-orders'
import { reorderAction } from '@/lib/account-actions'
import type { OrderCardAction as Action } from '@/lib/order-card-state'

type OrderCardActionProps = {
  action: Action
  number: number
}

const copy = accountOrdersContent.actions

/** Sits above the card's stretched link, so it takes its own tap. */
const BASE =
  'relative z-10 inline-flex h-10 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-ck-button! px-4 text-[0.875rem]! font-medium! no-underline outline-none touch-manipulation transition-[filter,background-color] duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none'

/** Filled: the next thing to do (track it, review it). */
const SOLID = `${BASE} bg-ck-button! text-ck-button-ink! hover:brightness-[1.08]`

/** Outlined: the quieter ones. */
const OUTLINE = `${BASE} border! border-ck-ink! bg-transparent! text-ck-ink! hover:bg-ck-soft!`

/**
 * The card's one button (Figma 1435:15198). Track order and Leave review are filled; View order,
 * Get help and Buy again are outlined. Buy again puts the order back in the cart; the others open
 * the order page (Leave review at its items, Get help at its help card).
 */
export default function OrderCardAction({ action, number }: OrderCardActionProps) {
  // Early returns
  if (action === 'buyAgain') {
    return (
      <form action={reorderAction.bind(null, number)} className="relative z-10">
        <button type="submit" className={OUTLINE}>
          {copy.buyAgain}
        </button>
      </form>
    )
  }
  // Render logic
  const href = `/account/orders/${number}`
  const solid = action === 'track' || action === 'review'
  const to =
    action === 'review' ? `${href}#order-items` : action === 'help' ? `${href}#order-help` : href
  return (
    <Link href={to} className={solid ? SOLID : OUTLINE}>
      {copy[action]}
    </Link>
  )
}
