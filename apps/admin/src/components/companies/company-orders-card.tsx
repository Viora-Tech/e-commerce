'use client'

import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import StatusLabel from '@/components/status/status-label'
import { companyPageContent } from '@/data/companies'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'
import { routes } from '@/lib/routes'
import type { CompanyDetail } from './company-types'

type CompanyOrdersCardProps = { company: CompanyDetail }

/** The latest orders of every contact, newest first, each a link to its order page. */
export default function CompanyOrdersCard({ company }: CompanyOrdersCardProps) {
  // Hooks
  const { orders: copy } = useCopy(companyPageContent)
  const locale = useLocale()

  // Render logic
  const orders = company.orders

  return (
    <DataCard title={copy.heading} flush={orders.length > 0}>
      {orders.length === 0 ? (
        <EmptyState variant="plain" size="sm" body={copy.empty} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <Link
                  href={routes.orders.detail(o.id)}
                  className="text-body-strong text-ink-strong hover:underline"
                >
                  #{o.number}
                </Link>
                <span className="truncate text-caption text-muted-foreground">
                  {formatDateTime(o.placedAt, locale)} ·{' '}
                  {copy.by(o.customerName || o.customerEmail || '')}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {o.status === 'cancelled' ? (
                  <StatusLabel kind="order" value={o.status} variant="soft" />
                ) : null}
                <StatusLabel kind="orderPayment" value={o.paymentStatus} variant="soft" />
                {o.status === 'cancelled' ? null : (
                  <StatusLabel kind="fulfilment" value={o.fulfillmentStatus} variant="soft" />
                )}
              </span>
              <span className="w-24 shrink-0 text-right text-body tabular-nums">
                {formatPaise(o.totalPaise, locale)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </DataCard>
  )
}
