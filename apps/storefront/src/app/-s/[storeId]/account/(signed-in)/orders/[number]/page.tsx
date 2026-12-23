import { loadEnv } from '@commerce/config'
import {
  getCustomerOrder,
  installedApps,
  orderReturnState,
  orderViewToken,
  shopperOrderActions,
  storefrontOriginFor,
} from '@commerce/core'
import { getRegistries } from '@commerce/core/registries'
import { order, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import OrderDetail from '@/components/account/order-detail'
import OrderHelpPanel from '@/components/account/order-help-panel'
import OrderLineReview from '@/components/account/order-line-review'
import RequestsCard from '@/components/account/requests-card'
import ReturnsCard from '@/components/account/returns-card'
import BalanceDue from '@/components/checkout/balance-due'
import { accountContent, formatAccountDate } from '@/data/account'
import { storeTimeZone } from '@/lib/account'
import { orderReviews } from '@/lib/account-reviews'
import { requireCustomer } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { MARKET_HEADERS } from '@/lib/markets'
import { orderAftercare } from '@/lib/order-aftercare'
import { orderHelpBlocks } from '@/lib/order-help'
import { storeCheckoutMethods } from '@/lib/payments'
import { balanceView, storePreorderPolicy } from '@/lib/preorder'
import { inStore } from '@/lib/store-context'

type OrderPageProps = {
  params: Promise<{ storeId: string; number: string }>
  searchParams: Promise<{ reorder?: string; return?: string }>
}

export async function generateMetadata({
  params,
}: Pick<OrderPageProps, 'params'>): Promise<Metadata> {
  const { number } = await params
  return { title: accountContent.orders.order(Number(number)) }
}

export default async function AccountOrderPage({ params, searchParams }: OrderPageProps) {
  const { storeId, number } = await params
  const me = await requireCustomer(storeId, `/account/orders/${encodeURIComponent(number)}`)
  const data = await inStore(storeId, async (tx) => {
    const found = await getCustomerOrder({ storeId, tx }, me.id, Number(number))
    if (!found) return null
    const methods = await storeCheckoutMethods(tx, storeId).catch(() => [])
    // A deposit pre-order with its balance still owed gets the "Pay balance" block.
    const [raw] =
      found.balanceDuePaise > 0 ? await tx.select().from(order).where(eq(order.id, found.id)) : []
    const returns = await orderReturnState({ storeId, tx }, found.id)
    return {
      order: found,
      timeZone: await storeTimeZone(tx, storeId),
      methodLabel: methods.find((m) => m.id === found.paymentMethod)?.label ?? null,
      balance: raw ? balanceView(raw, await storePreorderPolicy(tx, storeId)) : null,
      returns,
      aftercare: returns ? await orderAftercare({ storeId, tx }, found.id, returns) : null,
      selfService: await shopperOrderActions({ storeId, tx }, found.id),
      // "Leave a review" under each delivered item, through the Reviews app when it is installed.
      reviews: await orderReviews({ storeId, tx }, me, found),
    }
  })
  if (!data) notFound()

  const query = await searchParams
  const env = loadEnv(process.env)
  // Documents installed apps offer for this order, e.g. the GST invoice download.
  const links = await getRegistries().orderLinks(
    await installedApps(db(), storeId),
    {
      storeId,
      inStore: (fn) => withStore(db(), storeId, fn),
      settingsSecret: env.SETTINGS_SECRET,
      // Links apps build open on this store's own domain (STOREFRONT_URL is the fallback).
      storefrontUrl: await inStore(storeId, (tx) =>
        storefrontOriginFor(tx, storeId, env.STOREFRONT_URL),
      ),
      surface: 'storefront',
    },
    data.order.id,
  )
  const { aftercare, returns, timeZone } = data
  // The actions column: one block per option the shop has on, open or not, with the reason.
  const blocks = returns
    ? orderHelpBlocks({
        selfService: data.selfService,
        orderNumber: data.order.number,
        ret: returns.policy.enabled ? returns.eligibility : null,
        exchange: aftercare?.exchange ?? null,
        warranty: aftercare?.cover
          ? { ...aftercare.cover, cancelled: data.order.status === 'cancelled' }
          : null,
        formatDate: (d) => formatAccountDate(d, timeZone),
      })
    : orderHelpBlocks({
        orderNumber: data.order.number,
        ret: null,
        exchange: null,
        warranty: null,
        formatDate: (d) => formatAccountDate(d, timeZone),
        selfService: data.selfService,
      })
  const asked = (aftercare?.requests.length ?? 0) > 0
  const panel = blocks.length > 0
  // The returns card now only lists returns so far; with no actions column it keeps its own
  // window line and start button, as before.
  const plain =
    (!panel && !asked) ||
    query.return === 'sent' ||
    returns?.returns.some((r) => r.kind === 'return')
  // An exchanged or claimed item reached the shopper first: its way back is not a failed delivery.
  const shown: typeof data.order =
    asked && data.order.shipment === 'rto' ? { ...data.order, shipment: 'delivered' } : data.order
  const locale = (await headers()).get(MARKET_HEADERS.locale) ?? 'en'
  const lineExtras: Record<string, ReactNode> = {}
  for (const item of data.reviews?.items ?? []) {
    const line = data.order.lines.find((l) => l.id === item.lineId)
    if (!line || !data.reviews) continue
    lineExtras[item.lineId] = (
      <OrderLineReview
        item={item}
        line={line}
        orderNumber={data.order.number}
        knownName={me.name ?? data.order.address?.name ?? ''}
        maxPhotos={data.reviews.maxPhotos}
        locale={locale}
      />
    )
  }
  return (
    <OrderDetail
      order={shown}
      timeZone={data.timeZone}
      paymentMethodLabel={data.methodLabel}
      links={links}
      reorderEmpty={query.reorder === 'none'}
      lineExtras={lineExtras}
      actions={
        panel ? (
          <OrderHelpPanel
            blocks={blocks}
            orderNumber={data.order.number}
            current={data.order.address}
          />
        ) : null
      }
      returns={
        returns ? (
          <>
            {aftercare && aftercare.requests.length > 0 ? (
              <RequestsCard
                requests={aftercare.requests}
                orderNumber={data.order.number}
                timeZone={timeZone}
              />
            ) : null}
            {plain ? (
              <ReturnsCard
                state={returns}
                orderNumber={data.order.number}
                timeZone={timeZone}
                justSent={query.return === 'sent'}
                listOnly={panel || asked}
              />
            ) : null}
          </>
        ) : null
      }
      balance={
        data.balance ? (
          <BalanceDue
            orderNumber={data.order.number}
            viewToken={orderViewToken(data.order.id, env.SETTINGS_SECRET)}
            balance={data.balance}
            timeZone={data.timeZone}
          />
        ) : null
      }
    />
  )
}
