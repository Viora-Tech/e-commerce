'use client'

import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import TotalsList from '@/components/layout/totals-list'
import { orderReplacementContent } from '@/data/order-replacement'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { orderActionIcon } from '@/lib/order-action-menu'
import { routes } from '@/lib/routes'
import ReplacementGst from './replacement-gst'
import { replacementNotes, replacementNumber, replacementProfitLines } from './replacement-lines'
import type { ReplacementActions, ReplacementView } from './use-order-replacement'

type ReplacementCardProps = {
  orderId: string
  view: ReplacementView
  actions: ReplacementActions
}

/**
 * On both the old order and the one that replaced it: a link to the other, one profit for the
 * two with its lines, what is missing from it, and the GST facts (owner, 15 Dec 2026).
 */
export default function ReplacementCard({ orderId, view, actions }: ReplacementCardProps) {
  // Hooks
  const { card: copy } = useCopy(orderReplacementContent)
  const fmt = useFormat()

  // Render logic
  const { link, orders, profit, gst } = view
  // Oldest first, so the neighbours are the order this one replaced and the one that replaced it.
  const at = orders.findIndex((o) => o.id === orderId)
  const neighbours = [
    { label: copy.replaces, order: orders[at - 1] },
    { label: copy.replacedBy, order: orders[at + 1] },
  ]
  const itemBack =
    link.itemState === 'received' && link.itemReceivedOn
      ? copy.itemBack.received(fmt.date(`${link.itemReceivedOn}T12:00:00Z`))
      : link.itemState === 'not_returning'
        ? copy.itemBack.not_returning
        : copy.itemBack.waiting
  const notes = replacementNotes(view, copy, fmt.money)

  return (
    <DataCard
      title={copy.title}
      menu={[
        {
          label: copy.edit,
          icon: orderActionIcon('editReplacement'),
          onSelect: actions.onEdit,
          hidden: !actions.onEdit,
        },
        {
          label: copy.remove,
          icon: orderActionIcon('removeReplacement'),
          onSelect: actions.onRemove,
          hidden: !actions.onRemove,
          destructive: true,
        },
      ]}
    >
      <div className="flex flex-col gap-3 text-body">
        {neighbours.map(({ label, order }) =>
          order ? (
            <p key={order.id}>
              {label}{' '}
              <Link
                href={routes.orders.detail(order.id)}
                className="text-link underline-offset-2 hover:underline"
              >
                {`#${order.number}`}
              </Link>
              <span className="text-muted-foreground">{` · ${fmt.date(order.placedAt)}`}</span>
            </p>
          ) : null,
        )}
        <TotalsList lines={[{ label: copy.item, value: itemBack }]} />
        {link.reason ? (
          <p className="text-muted-foreground">{`${copy.reason}: ${link.reason}`}</p>
        ) : null}
        {profit ? (
          <TotalsList
            className="border-hairline border-t pt-3"
            lines={replacementProfitLines(profit, link.supplierCreditPaise, copy, fmt.money)}
          />
        ) : null}
        {notes.length > 0 ? (
          <ul className="flex flex-col gap-1 text-caption text-muted-foreground">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
        {gst ? (
          <ReplacementGst
            gst={gst}
            oldNumber={replacementNumber(view, link.replacesOrderId)}
            newNumber={replacementNumber(view, link.orderId)}
          />
        ) : null}
      </div>
    </DataCard>
  )
}
