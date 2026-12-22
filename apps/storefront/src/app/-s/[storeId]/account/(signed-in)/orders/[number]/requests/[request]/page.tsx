import { getCustomerOrder, readStoreProfile, shopperRequests } from '@commerce/core'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import AftercareHead from '@/components/account/aftercare-head'
import ClaimMessages from '@/components/account/claim-messages'
import OfferAnswer from '@/components/account/offer-answer'
import RequestItemCard from '@/components/account/request-item-card'
import RequestSteps from '@/components/account/request-steps'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { storeTimeZone } from '@/lib/account'
import { CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import { requireCustomer } from '@/lib/customer-session'
import { requestNow } from '@/lib/request-now'
import { inStore } from '@/lib/store-context'

type RequestPageProps = {
  params: Promise<{ storeId: string; number: string; request: string }>
  searchParams: Promise<{ sent?: string }>
}

const copy = aftercareContent.status

export const metadata: Metadata = { title: aftercareContent.list.title }

/** One exchange or warranty claim: where it stands, its steps and the items. */
export default async function AccountRequestPage({ params, searchParams }: RequestPageProps) {
  const { storeId, number, request } = await params
  const me = await requireCustomer(
    storeId,
    `/account/orders/${encodeURIComponent(number)}/requests/${encodeURIComponent(request)}`,
  )
  const data = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const order = await getCustomerOrder(ctx, me.id, Number(number))
    const row = order
      ? (await shopperRequests(ctx, order.id)).find((r) => r.number === Number(request))
      : undefined
    return order && row
      ? {
          order,
          row,
          email: (await readStoreProfile(ctx)).contactEmail,
          timeZone: await storeTimeZone(tx, storeId),
        }
      : null
  })
  if (!data) notFound()
  const { order, row, timeZone } = data
  const now = requestNow(row, (d) => formatAccountDate(d, timeZone))
  const declined = row.status === 'rejected'
  const button = `${CK_BUTTON_SECONDARY} h-13! w-full`

  return (
    <div className="flex max-w-[40rem] flex-col gap-4 sm:gap-6">
      <AftercareHead
        orderNumber={order.number}
        title={copy.title[row.kind]}
        intro={copy.line(row.label, order.number)}
      />
      {(await searchParams).sent && row.status === 'requested' ? (
        <p className="text-[0.9375rem] text-ck-success" role="status">
          {copy.sent}
        </p>
      ) : null}
      <div
        className={`flex flex-col gap-0.5 rounded-ck border px-4 py-3 ${declined ? 'border-ck-danger bg-ck-danger-soft' : 'border-ck-line-strong bg-ck-soft'}`}
      >
        <p
          className={`text-[0.9375rem] font-medium ${declined ? 'text-ck-danger' : 'text-ck-ink'}`}
        >
          {now.title}
        </p>
        {now.body ? <p className="text-[0.875rem] break-words text-ck-muted">{now.body}</p> : null}
      </div>
      {row.offer ? (
        <OfferAnswer
          requestId={row.id}
          orderNumber={order.number}
          offer={row.offer}
          expected={
            row.offer.expectedOn
              ? formatAccountDate(new Date(row.offer.expectedOn), timeZone)
              : null
          }
        />
      ) : null}
      <RequestSteps request={row} timeZone={timeZone} />
      <RequestItemCard
        request={row}
        imageUrl={order.lines.find((l) => l.id === row.item?.orderLineId)?.imageUrl ?? null}
        timeZone={timeZone}
      />
      {row.kind === 'warranty' ? (
        <ClaimMessages
          storeId={storeId}
          customerId={me.id}
          claimId={row.id}
          orderNumber={order.number}
          requestNumber={row.number}
          timeZone={timeZone}
        />
      ) : null}
      {declined && data.email ? (
        <p className="text-[0.9375rem] text-ck-muted">{copy.wrong}</p>
      ) : null}
      {row.newOrder ? (
        <Link href={`/account/orders/${row.newOrder.number}`} className={button}>
          {copy.trackNew}
        </Link>
      ) : null}
      {data.email ? (
        <a
          href={`mailto:${data.email}?subject=${encodeURIComponent(copy.line(row.label, order.number))}`}
          className={button}
        >
          {copy.contact}
        </a>
      ) : null}
    </div>
  )
}
