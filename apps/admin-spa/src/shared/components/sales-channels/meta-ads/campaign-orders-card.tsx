'use client'

import type { AdsOrderRow } from '@commerce/core'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type CampaignOrdersCardProps = { orders: AdsOrderRow[] }

const HOUR = 3_600_000
const TONE = { sale: 'success', pending: 'attention', excluded: 'neutral' } as const

/** "Orders from this campaign": which ad, how long from click to order, total, and where it stands. */
export default function CampaignOrdersCard({ orders }: CampaignOrdersCardProps) {
  // Hooks
  const { detail: copy, none } = useCopy(metaAdsContent)
  const f = useFormat()

  // Render logic
  const gap = (o: AdsOrderRow) => {
    const ms = new Date(o.placedAt).getTime() - new Date(o.clickedAt).getTime()
    const hours = Math.round(ms / HOUR)
    if (hours < 1) return copy.sameDay
    if (hours < 24) return copy.later(copy.hours(hours))
    return copy.later(copy.days(Math.round(hours / 24)))
  }
  const label = (o: AdsOrderRow) =>
    o.state === 'excluded' && o.reason
      ? copy.payment[o.reason]
      : copy.payment[o.state === 'sale' ? 'sale' : 'pending']

  return (
    <DataCard title={copy.orders} count={orders.length} flush>
      {orders.length === 0 ? (
        <p className="border-hairline border-t px-4 py-4 text-body text-muted-foreground">
          {copy.noOrders}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{copy.orderColumns.order}</TableHead>
              <TableHead>{copy.orderColumns.ad}</TableHead>
              <TableHead>{copy.orderColumns.gap}</TableHead>
              <TableHead className="text-right">{copy.orderColumns.total}</TableHead>
              <TableHead>{copy.orderColumns.payment}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.slice(0, 50).map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link
                    href={routes.orders.detail(o.id)}
                    className="block font-medium text-ink-strong tabular-nums hover:underline"
                  >
                    #{o.number}
                  </Link>
                  {o.customerName ? (
                    <span className="block truncate text-caption text-muted-foreground">
                      {o.customerName}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="max-w-[12rem] truncate">{o.adName ?? none}</TableCell>
                <TableCell>{gap(o)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {f.moneyWhole(o.totalPaise)}
                </TableCell>
                <TableCell>
                  <StatusChip tone={TONE[o.state]}>{label(o)}</StatusChip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataCard>
  )
}
