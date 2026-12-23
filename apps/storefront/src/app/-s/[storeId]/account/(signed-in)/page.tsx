import { nextRewardOf, pointsWorthPaise } from '@commerce/blocks/loyalty'
import {
  installedApps,
  listCustomerOrders,
  loyaltyState,
  spendableStoreCredit,
} from '@commerce/core'
import { review } from '@commerce/plugin-reviews/schema'
import { REVIEWS_ID } from '@commerce/plugin-reviews/settings'
import { and, eq, inArray } from 'drizzle-orm'
import type { Metadata } from 'next'
import AccountPageHead from '@/components/account/account-page-head'
import LoyaltyStatusSummary from '@/components/account/loyalty-status-summary'
import OrderList from '@/components/account/order-list'
import StoreCreditSummary from '@/components/account/store-credit-summary'
import { accountContent } from '@/data/account'
import { accountOrdersContent } from '@/data/account-orders'
import { storeTimeZone } from '@/lib/account'
import { requireCustomer } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { loyaltyViewFor } from '@/lib/loyalty-view'
import { tabFromQuery } from '@/lib/order-card-state'
import { requestOrigin } from '@/lib/seo'
import { inStore } from '@/lib/store-context'

type OrdersPageProps = {
  params: Promise<{ storeId: string }>
  searchParams: Promise<{ tab?: string | string[] }>
}

export const metadata: Metadata = { title: accountContent.orders.title }

/**
 * The account's home: the member's points (Loyalty points app, when switched on), store credit to
 * spend (when there is some), then the shopper's orders in Active / Completed tabs.
 */
export default async function OrdersPage({ params, searchParams }: OrdersPageProps) {
  const { storeId } = await params
  const tab = tabFromQuery((await searchParams).tab)
  const me = await requireCustomer(storeId, '/account')
  const reviewsOn = (await installedApps(db(), storeId)).includes(REVIEWS_ID)
  const { orders, timeZone, creditPaise, loyaltyStatus, reviewable } = await inStore(
    storeId,
    async (tx) => {
      const loyalty = await loyaltyState(tx, storeId)
      const orders = await listCustomerOrders({ storeId, tx }, me.id)
      // "Leave review" on a delivered order while the Reviews app is on, until the shopper has
      // reviewed as many of its products as it holds.
      const delivered = reviewsOn ? orders.filter((o) => o.shipment === 'delivered') : []
      const written = delivered.length
        ? await tx
            .selectDistinct({ orderId: review.orderId, productId: review.productId })
            .from(review)
            .where(
              and(
                eq(review.customerId, me.id),
                inArray(
                  review.orderId,
                  delivered.map((o) => o.id),
                ),
              ),
            )
        : []
      return {
        orders,
        reviewable: new Set(
          delivered
            .filter((o) => written.filter((w) => w.orderId === o.id).length < o.productCount)
            .map((o) => o.id),
        ),
        timeZone: await storeTimeZone(tx, storeId),
        creditPaise: await spendableStoreCredit({ storeId, tx }, me.id),
        // Loyalty points app, Placements → Customer accounts → Loyalty status.
        loyaltyStatus: loyalty.installed && loyalty.settings.pages.accountStatus,
      }
    },
  )
  const view = loyaltyStatus ? await loyaltyViewFor(storeId, await requestOrigin()) : null
  const member = view?.live ? view.member : null
  const next = member && view ? nextRewardOf(view.rewards, member.points) : null
  return (
    <>
      <AccountPageHead title={accountContent.orders.title} intro={accountOrdersContent.intro} />
      {member && view ? (
        <LoyaltyStatusSummary
          points={member.points}
          ready={next?.kind === 'available' ? next.count : 0}
          worthPaise={pointsWorthPaise(member.points, view)}
        />
      ) : null}
      <StoreCreditSummary balancePaise={creditPaise} />
      <OrderList orders={orders} timeZone={timeZone} tab={tab} reviewable={reviewable} />
    </>
  )
}
