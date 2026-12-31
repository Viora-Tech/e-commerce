'use client'

import type { ComponentType } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { MUTED_TEXT, PRIMARY_BUTTON } from './cart-upsell-styles'
import type { DrawerLook, DrawerSectionKey } from './cart-upsell-types'
import { sectionShown } from './drawer-rules'

/** A placeholder box (the storefront passes shadcn's `Skeleton`). */
export type DrawerSkeleton = ComponentType<{ className?: string }>

type CartDrawerPendingProps = {
  /**
   * What stands in: the rewards bar, the upsell cards or the footer while the cart is read, or
   * (`offline`) the footer when the read failed but the drawer still shows the line just added.
   */
  part: 'rewards' | 'upsells' | 'footer' | 'offline'
  look: DrawerLook
  Skeleton?: DrawerSkeleton | undefined
  prefix: string
}

/** The pulse over each placeholder, in the drawer's own line colour. */
const TONE = 'bg-(--cu-line)'

/**
 * The drawer's placeholders while an add is on its way and the cart is read (owner, 31 Dec
 * 2026: the drawer opens at the click with the line, "rest we can ask the server while showing
 * skeleton placeholder"). Each one has the size of the part it stands for (`CartDrawerRewards`,
 * `CartDrawerUpsells`, the footer's code link and Checkout), so nothing jumps when the answer
 * lands; a part the answer leaves out simply goes.
 */
export default function CartDrawerPending({
  part,
  look,
  Skeleton = PlainSkeleton,
  prefix,
}: CartDrawerPendingProps) {
  // Helpers
  const on = (key: DrawerSectionKey) => sectionShown(look, key)

  // Early returns
  if (part === 'rewards')
    return (
      <div
        className="flex flex-col gap-2 border-b border-(--cu-line) px-4 pt-3 pb-1"
        aria-hidden="true"
      >
        <Skeleton className={`${TONE} h-[1.125rem] w-3/5 self-center`} />
        <div className="mx-2 pt-[0.5625rem] pb-6">
          <Skeleton className={`${TONE} h-1.5 w-full rounded-full`} />
        </div>
      </div>
    )

  if (part === 'upsells')
    return (
      <div className="flex flex-col gap-2 px-4 pt-3 pb-4" aria-hidden="true">
        <Skeleton className={`${TONE} h-5 w-36`} />
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-(--cu-radius) bg-(--cu-surface) p-2"
          >
            <Skeleton className={`${TONE} size-14 shrink-0`} />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className={`${TONE} h-3.5 w-4/5`} />
              <Skeleton className={`${TONE} h-3.5 w-1/3`} />
            </div>
            <Skeleton className={`${TONE} h-8 w-14 shrink-0`} />
          </div>
        ))}
      </div>
    )

  if (part === 'offline')
    return (
      <div className="flex flex-col gap-2.5 border-t border-(--cu-line) px-4 py-3">
        <a className={PRIMARY_BUTTON} href={`${prefix}/checkout`}>
          {look.footer.checkoutText}
        </a>
        <a className={`${MUTED_TEXT} text-center underline`} href={`${prefix}/cart`}>
          {copy.viewCart}
        </a>
      </div>
    )

  // Render logic
  return (
    <div
      className="flex flex-col gap-2.5 border-t border-(--cu-line) px-4 py-3"
      aria-hidden="true"
    >
      {on('discountCode') ? <Skeleton className={`${TONE} h-[1.125rem] w-28`} /> : null}
      <Skeleton className={`${TONE} min-h-11 w-full rounded-(--cu-btn-radius)`} />
      {on('trust') || on('paymentIcons') ? (
        <Skeleton className={`${TONE} h-[1.125rem] w-40 self-center`} />
      ) : null}
    </div>
  )
}

/** Without the storefront's: the same pulse, for a drawer drawn elsewhere. */
function PlainSkeleton({ className = '' }: { className?: string }) {
  return <div data-slot="skeleton" className={`animate-pulse rounded-md ${className}`} />
}
