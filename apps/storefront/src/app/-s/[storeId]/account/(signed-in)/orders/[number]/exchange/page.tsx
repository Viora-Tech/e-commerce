import { formatPaise } from '@commerce/blocks'
import {
  exchangeState,
  exchangesUsed,
  getCustomerOrder,
  listAddresses,
  orderReturnState,
} from '@commerce/core'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import ExchangeForm from '@/components/account/exchange-form'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { storeTimeZone } from '@/lib/account'
import { requireCustomer } from '@/lib/customer-session'
import { inStore } from '@/lib/store-context'

type ExchangePageProps = { params: Promise<{ storeId: string; number: string }> }

export const metadata: Metadata = { title: aftercareContent.exchange.title }

/** "Exchange an item": another size or colour of something on this order. */
export default async function AccountExchangePage({ params }: ExchangePageProps) {
  const { storeId, number } = await params
  const me = await requireCustomer(
    storeId,
    `/account/orders/${encodeURIComponent(number)}/exchange`,
  )
  const data = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const found = await getCustomerOrder(ctx, me.id, Number(number))
    if (!found) return null
    return {
      order: found,
      state: await exchangeState(ctx, found.id),
      returns: await orderReturnState(ctx, found.id),
      used: await exchangesUsed(ctx, found.id),
      saved: await listAddresses(ctx, me.id),
      timeZone: await storeTimeZone(tx, storeId),
    }
  })
  if (!data?.state || !data.returns) notFound()
  const { order, state, returns } = data
  if (!state.open) redirect(`/account/orders/${order.number}`)

  const until = state.closesAt ? formatAccountDate(state.closesAt, data.timeZone) : ''
  const intro =
    state.feePaise > 0 || data.used === 0
      ? aftercareContent.exchange.intro(
          until,
          state.feePaise > 0 ? formatPaise(state.feePaise) : null,
        )
      : aftercareContent.exchange.introFree(until)

  return (
    <ExchangeForm
      orderNumber={order.number}
      intro={intro}
      feePaise={state.feePaise}
      sendWhen={returns.policy.exchange.sendWhen}
      holdDays={returns.policy.exchange.holdDays}
      original={order.address}
      saved={data.saved}
      returnHref={returns.eligibility.open ? `/account/orders/${order.number}/return` : null}
      lines={state.lines.map((l) => {
        const own = order.lines.find((x) => x.id === l.lineId)
        return {
          lineId: l.lineId,
          title: l.title,
          variantTitle: l.variantTitle && l.variantTitle !== 'Default' ? l.variantTitle : null,
          imageUrl: l.imageUrl,
          pricePaise: own?.unitPricePaise ?? 0,
          returnable: l.returnable,
          productHref: own?.productHandle ? `/products/${own.productHandle}` : null,
          options: l.options,
          variants: l.variants,
        }
      })}
    />
  )
}
