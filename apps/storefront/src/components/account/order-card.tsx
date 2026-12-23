import { formatPaise } from '@commerce/blocks'
import type { ShopperOrderSummary } from '@commerce/core'
import Link from 'next/link'
import type { CSSProperties } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import {
  accountContent,
  formatAccountDate,
  orderStatusLabels,
  paymentLabels,
  paymentPillShown,
  shipmentLabels,
} from '@/data/account'
import { accountOrdersContent } from '@/data/account-orders'
import { ACCOUNT_STAGGER } from '@/lib/account-classes'
import { CK_CARD, CK_LIFT } from '@/lib/checkout-classes'
import { orderCardAction, orderChipTone } from '@/lib/order-card-state'
import OrderCardAction from './order-card-action'
import OrderStatusChip from './order-status-chip'

type OrderCardProps = {
  order: ShopperOrderSummary
  timeZone: string
  /** Position in the list, for the rise-in stagger. */
  index: number
  /** The Reviews app is on and this order has a product the shopper has not reviewed. */
  canReview: boolean
}

const copy = accountContent.orders

/**
 * One order (Figma 1435:15182): the first product's picture, its name with "and N more items",
 * the number and date, the state chip, then the total and one button. The name is a link
 * stretched over the whole card, so a tap anywhere opens the order; the button keeps its own tap.
 */
export default function OrderCard({ order: o, timeZone, index, canReview }: OrderCardProps) {
  // Render logic
  const picture = o.thumbnails[0] ?? o.firstImage
  const others = Math.max(0, o.productCount - 1)
  const cancelled = o.status === 'cancelled'
  const payment = o.payment !== 'paid' && paymentPillShown(o.status, o.payment)

  return (
    <li
      style={{ '--i': index } as CSSProperties}
      className={`${CK_CARD} ${CK_LIFT} ${ACCOUNT_STAGGER} relative flex gap-4 p-4 transition-[scale] duration-(--duration-press) ease-out focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-[a:active]:scale-(--motion-card-press-scale)`}
    >
      <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-ck bg-ck-soft text-ck-muted sm:size-24">
        {picture ? (
          // biome-ignore lint/performance/noImgElement: product media is on the store's CDN, as in the blocks package.
          <img src={picture.url} alt={picture.alt ?? ''} className="size-full! object-cover" />
        ) : (
          <CheckoutIcon name="bag" className="size-6" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link
          href={`/account/orders/${o.number}`}
          className="text-[0.9375rem]! font-semibold! leading-snug text-ck-ink! no-underline outline-none after:absolute after:inset-0 after:rounded-ck after:content-['']"
        >
          {o.firstTitle ?? copy.order(o.number)}
        </Link>
        {others > 0 ? (
          <span className="text-[0.8125rem] text-ck-muted">
            {accountOrdersContent.more(others)}
          </span>
        ) : null}
        <span className="text-[0.8125rem] text-ck-muted">
          {copy.order(o.number)} · {copy.placedOn(formatAccountDate(o.placedAt, timeZone))}
          {payment ? ` · ${paymentLabels[o.payment]}` : null}
        </span>
        <span className="flex pt-1.5 pb-1">
          <OrderStatusChip
            label={cancelled ? orderStatusLabels.cancelled : shipmentLabels[o.shipment]}
            tone={orderChipTone(o)}
          />
        </span>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="text-[1rem] font-bold tabular-nums">{formatPaise(o.totalPaise)}</span>
          <OrderCardAction action={orderCardAction(o, canReview)} number={o.number} />
        </div>
      </div>
    </li>
  )
}
