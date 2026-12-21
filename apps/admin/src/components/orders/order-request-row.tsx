'use client'

import { returnReasonLabel } from '@commerce/core/returns'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import ProductThumb from '@/components/products/product-thumb'
import StatusLabel from '@/components/status/status-label'
import { orderRequestsContent } from '@/data/order-requests'
import { returnsContent } from '@/data/returns'
import { statusEntry } from '@/data/status'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat, useLocale } from '@/hooks/use-copy'
import { expectedDayLabel } from '@/lib/expected-day'
import { routes } from '@/lib/routes'
import { localizeStatusLabel } from '@/lib/status-labels'
import { oldItemText, resultLabel } from './order-requests'
import type { OrderReturn } from './use-order-returns'

type OrderRequestRowProps = { request: OrderReturn }

/**
 * One return, exchange or claim on the order page: which items, what was wrong, whether the old
 * one is back and where the new one is, so nobody opens the request just to find out.
 */
export default function OrderRequestRow({ request: r }: OrderRequestRowProps) {
  // Hooks
  const copy = useCopy(orderRequestsContent)
  const words = useCopy(returnsContent)
  const { problem } = useCopy(warrantyDetailContent)
  const fmt = useFormat()
  const locale = useLocale()

  // Render logic
  const parcel = r.newOrder?.parcel
  const expected =
    parcel && parcel.status !== 'delivered' ? expectedDayLabel(parcel.expectedDate, fmt) : null
  const facts: { label: string; value: ReactNode }[] = [
    ...(r.reason && r.kind !== 'rto'
      ? [{ label: copy.problem, value: returnReasonLabel(r.reason, words.reasons, problem.labels) }]
      : []),
    ...(r.kind === 'rto' ? [] : [{ label: copy.oldItem, value: oldItemText(r, copy, fmt) }]),
    ...(r.newOrder
      ? [
          {
            label: copy.newItem,
            value: (
              <>
                <Link
                  href={routes.orders.detail(r.newOrder.id)}
                  className="text-link underline-offset-2 hover:underline"
                >
                  {copy.order(r.newOrder.number)}
                </Link>
                {parcel
                  ? ` · ${parcel.courier} · ${localizeStatusLabel(
                      statusEntry('shipment', parcel.status).label,
                      locale,
                    )}`
                  : r.newOrder.sentAt
                    ? ` · ${copy.sent(fmt.pattern(r.newOrder.sentAt, { day: 'numeric', month: 'short' }))}`
                    : ` · ${copy.notSent}`}
                {expected ? `, ${copy.expected(expected)}` : null}
              </>
            ),
          },
        ]
      : []),
  ]

  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <Link
          href={routes.orders.returnDetail(r.id)}
          className="text-body-strong text-foreground hover:underline"
        >
          {r.label} · {words.kind[r.kind]}
        </Link>
        <StatusLabel
          kind="return"
          value={r.status}
          label={r.kind === 'rto' ? words.rtoStatus[r.status] : resultLabel(r, copy)}
        />
      </div>
      {r.lines.map((l) => {
        const variant = l.variantTitle && l.variantTitle !== 'Default' ? l.variantTitle : null
        return (
          <div key={l.id} className="flex items-center gap-3">
            <ProductThumb url={l.imageUrl} alt="" className="size-10" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-body text-foreground">{l.title}</span>
              <span className="truncate text-caption text-muted-foreground">
                {[variant, `× ${l.returnQuantity}`].filter(Boolean).join(' · ')}
              </span>
            </span>
          </div>
        )
      })}
      {facts.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="text-foreground">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  )
}
