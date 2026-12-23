import type { ShopperOrderSummary } from '@commerce/core'
import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { accountContent } from '@/data/account'
import { accountOrdersContent } from '@/data/account-orders'
import { ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT } from '@/lib/checkout-classes'
import { type OrderTab, orderTab } from '@/lib/order-card-state'
import OrderCard from './order-card'
import OrderTabs from './order-tabs'

type OrderListProps = {
  orders: ShopperOrderSummary[]
  timeZone: string
  /** Which tab is open (`?tab=completed`). */
  tab?: OrderTab
  /** Orders the shopper can still review (Reviews app on, a product not reviewed yet). */
  reviewable?: ReadonlySet<string>
}

const copy = accountContent.orders

/**
 * The shopper's orders (Figma 1436:15197, 1436:15434, 1436:15623): Active / Completed tabs with
 * counts, then the open tab's cards, two a row from `lg`.
 */
export default function OrderList({
  orders,
  timeZone,
  tab = 'active',
  reviewable = new Set(),
}: OrderListProps) {
  // Early returns
  if (orders.length === 0) {
    return (
      <div
        className={`${CK_CARD} ${CK_LIFT} flex flex-col items-center gap-3 px-6 py-10 text-center`}
      >
        <span className="grid size-12 place-items-center rounded-full bg-ck-soft text-ck-muted">
          <CheckoutIcon name="bag" className="size-5" />
        </span>
        <h2 className={ACCOUNT_CARD_TITLE}>{copy.emptyTitle}</h2>
        <p className="max-w-[22rem] text-[0.9375rem] text-ck-muted">{copy.emptyBody}</p>
        <Link href="/collections" className={`${CK_BUTTON_PRIMARY} mt-2 w-auto!`}>
          {copy.shop}
        </Link>
      </div>
    )
  }

  // Render logic
  const counts: Record<OrderTab, number> = { active: 0, completed: 0 }
  for (const o of orders) counts[orderTab(o)] += 1
  const shown = orders.filter((o) => orderTab(o) === tab)

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <OrderTabs current={tab} counts={counts} />
      {shown.length === 0 ? (
        <p className="py-6 text-center text-[0.9375rem] text-ck-muted">
          {accountOrdersContent.emptyTab[tab]}
        </p>
      ) : (
        <ul className="grid gap-3 sm:gap-4 lg:grid-cols-2 lg:gap-6">
          {shown.map((o, i) => (
            <OrderCard
              key={o.id}
              order={o}
              timeZone={timeZone}
              index={i}
              canReview={reviewable.has(o.id)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
