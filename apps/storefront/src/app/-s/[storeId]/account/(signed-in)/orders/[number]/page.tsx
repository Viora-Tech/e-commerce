import { loadEnv } from '@commerce/config'
import {
  getCustomerOrder,
  installedApps,
  orderReturnState,
  orderViewToken,
  storefrontOriginFor,
} from '@commerce/core'
import { getRegistries } from '@commerce/core/registries'
import { order, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import AftercareCard from '@/components/account/aftercare-card'
import OrderDetail from '@/components/account/order-detail'
import RequestsCard from '@/components/account/requests-card'
import ReturnsCard from '@/components/account/returns-card'
import BalanceDue from '@/components/checkout/balance-due'
import { accountContent, formatAccountDate } from '@/data/account'
import { storeTimeZone } from '@/lib/account'
import { requireCustomer } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { orderAftercare } from '@/lib/order-aftercare'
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
  const returnUntil = returns?.eligibility.open ? returns.eligibility.closesAt : null
  // Exchanges or claims are on: the two choices take the place of the one return button.
  const choices =
    aftercare && (returnUntil || aftercare.exchangeClosesAt || aftercare.covered.length > 0)
  const asked = (aftercare?.requests.length ?? 0) > 0
  const plain = (!choices && !asked) || returns?.returns.some((r) => r.kind === 'return')
  // An exchanged or claimed item reached the shopper first: its way back is not a failed delivery.
  const shown: typeof data.order =
    asked && data.order.shipment === 'rto' ? { ...data.order, shipment: 'delivered' } : data.order
  return (
    <OrderDetail
      order={shown}
      timeZone={data.timeZone}
      paymentMethodLabel={data.methodLabel}
      links={links}
      reorderEmpty={query.reorder === 'none'}
      returns={
        returns ? (
          <>
            {choices ? (
              <AftercareCard
                orderNumber={data.order.number}
                returnUntil={returnUntil ? formatAccountDate(returnUntil, timeZone) : null}
                exchangeUntil={
                  aftercare.exchangeClosesAt
                    ? formatAccountDate(aftercare.exchangeClosesAt, timeZone)
                    : null
                }
                covered={aftercare.covered.map((l) => ({
                  title: l.title,
                  until: formatAccountDate(l.endsAt, timeZone),
                }))}
              />
            ) : null}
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
                listOnly={Boolean(choices) || asked}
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
