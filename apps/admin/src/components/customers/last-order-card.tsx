'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import ProductThumb from '@/components/products/product-thumb'
import StatusLabel from '@/components/status/status-label'
import { customerPageContent } from '@/data/customer-page'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { formatPaise } from '@/lib/money'
import { routes } from '@/lib/routes'
import { type CustomerDetail, when } from './customer-detail-types'

type LastOrderCardProps = {
  customer: CustomerDetail
}

type Line = Awaited<ReturnType<typeof api.orders.linePeek>>[number]

/** Lines the card lists; a bigger order says the rest are on its page. */
const LINES_SHOWN = 5

/** The latest order's lines with pictures; none to read without an order. */
function linesOf(orderId: string | undefined): Promise<Line[]> {
  return orderId ? api.orders.linePeek({ id: orderId }) : Promise.resolve([])
}

/** The orders list searched for this customer: by email, else by phone (no customer filter yet). */
function ordersHref(customer: CustomerDetail): string {
  const query = customer.email ?? customer.phone
  return query ? `${routes.orders.list()}?query=${encodeURIComponent(query)}` : routes.orders.list()
}

/**
 * Shopify's "Last order placed": the newest order in full (number, payment and fulfilment,
 * date, the items with pictures and quantities, the total), then View all orders and Create
 * order. With no orders, a short empty state with Create order.
 */
export default function LastOrderCard({ customer }: LastOrderCardProps) {
  // Hooks
  const copy = useCopy(customerPageContent)
  const locale = useLocale()
  const { data: lines, failed } = useLoad<Line[]>(
    () => linesOf(customer.orders[0]?.id),
    [customer.orders[0]?.id],
  )

  // Helpers
  const last = customer.orders[0] ?? null
  const createOrder = (
    <Button
      variant="outline"
      size="sm"
      render={<Link href={routes.orders.newDraft(customer.id)} />}
      nativeButton={false}
    >
      <Plus aria-hidden="true" />
      {copy.lastOrder.createOrder}
    </Button>
  )

  // Early returns
  if (!last) {
    return (
      <DataCard title={copy.lastOrder.heading}>
        <EmptyState
          variant="inline"
          heading={copy.lastOrder.emptyHeading}
          body={copy.lastOrder.emptyBody}
          action={createOrder}
        />
      </DataCard>
    )
  }

  // Render logic
  const shown = (lines ?? []).slice(0, LINES_SHOWN)
  const closed = last.status !== 'open'

  return (
    <DataCard
      title={copy.lastOrder.heading}
      footer={
        <>
          <Button
            variant="outline"
            size="sm"
            render={<Link href={ordersHref(customer)} />}
            nativeButton={false}
          >
            {copy.lastOrder.viewAll(customer.orders.length)}
          </Button>
          {createOrder}
        </>
      }
    >
      <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={routes.orders.detail(last.id)}
              className="font-medium tabular-nums text-foreground hover:underline"
            >
              #{last.number}
            </Link>
            {closed ? <StatusLabel kind="order" value={last.status} variant="soft" /> : null}
            <StatusLabel kind="orderPayment" value={last.paymentStatus} variant="soft" />
            {last.status === 'cancelled' && last.fulfillmentStatus === 'unfulfilled' ? null : (
              <StatusLabel kind="fulfilment" value={last.fulfillmentStatus} variant="soft" />
            )}
          </div>
          <span className="text-caption text-muted-foreground">{when(last.placedAt, locale)}</span>
        </div>

        {failed ? (
          <p className="text-caption text-muted-foreground">{copy.lastOrder.linesFailed}</p>
        ) : !lines ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-8 w-1/2" />
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {shown.map((l) => (
              <li key={l.id} className="flex items-center gap-3">
                <ProductThumb url={l.image} alt={l.title ?? ''} className="size-10" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 text-body text-foreground">
                    {l.title ?? copy.lastOrder.untitled}
                  </span>
                  {l.variantTitle ? (
                    <span className="line-clamp-1 text-caption text-muted-foreground">
                      {l.variantTitle}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                  {copy.lastOrder.quantity(l.quantity)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {lines && lines.length > LINES_SHOWN ? (
          <Link
            href={routes.orders.detail(last.id)}
            className="text-caption text-muted-foreground underline-offset-4 hover:underline"
          >
            {copy.lastOrder.moreLines}
          </Link>
        ) : null}

        <div className="flex items-center justify-between border-t border-border pt-3 text-body">
          <span className="text-muted-foreground">{copy.lastOrder.total}</span>
          <span className="font-medium tabular-nums">{formatPaise(last.totalPaise, locale)}</span>
        </div>
      </div>
    </DataCard>
  )
}
