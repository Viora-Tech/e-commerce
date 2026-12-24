import { toneFor } from '@/components/status/tone'
import type { StatusTone } from '@/data/status'
import { ordersContent } from '@/data/orders'
import { useCopy } from '~/lib/copy'
import { StatusChip } from './status-chip'

type Copy = typeof ordersContent
type Table = Record<string, [label: (c: Copy) => string, tone: StatusTone]>

/**
 * The order statuses this app shows, with the same labels and tones as apps/admin
 * data/status.ts (`order`, `orderPayment`, `fulfilment`). That registry imports about thirty
 * copy files for every kind in the admin; these three need only the Orders copy, already in
 * the member's language, so no English-to-Hindi label lookup is needed either.
 */
const STATUS = {
  order: {
    draft: [(c) => c.status.draft, 'neutral'],
    open: [(c) => c.status.open, 'accent'],
    completed: [(c) => c.status.completed, 'success'],
    cancelled: [(c) => c.status.cancelled, 'neutral'],
  },
  orderPayment: {
    unpaid: [(c) => c.paymentStatus.unpaid, 'pending'],
    authorized: [(c) => c.paymentStatus.authorized, 'pending'],
    partially_paid: [(c) => c.paymentStatus.partially_paid, 'pending'],
    paid: [(c) => c.paymentStatus.paid, 'success'],
    partially_refunded: [(c) => c.paymentStatus.partially_refunded, 'neutral'],
    refunded: [(c) => c.paymentStatus.refunded, 'neutral'],
    refund_needed: [(c) => c.paymentStatus.refund_needed, 'error'],
    voided: [(c) => c.paymentVoided, 'neutral'],
    refund_due: [(c) => c.paymentRefundDue, 'error'],
  },
  fulfilment: {
    unfulfilled: [(c) => c.fulfillmentStatus.unfulfilled, 'pending'],
    partially_fulfilled: [(c) => c.fulfillmentStatus.partially_fulfilled, 'pending'],
    fulfilled: [(c) => c.fulfillmentStatus.fulfilled, 'success'],
    shipped: [(c) => c.fulfillmentStatus.shipped, 'accent'],
    partially_delivered: [(c) => c.fulfillmentStatus.partially_delivered, 'accent'],
    delivered: [(c) => c.fulfillmentStatus.delivered, 'success'],
    returned: [(c) => c.fulfillmentStatus.returned, 'neutral'],
  },
} satisfies Record<string, Table>

export type StatusKind = keyof typeof STATUS

/** The one status renderer (soft chip), as apps/admin components/status/status-label.tsx. */
export function StatusLabel(props: { kind: StatusKind; value: string; label?: string; class?: string }) {
  const copy = useCopy(ordersContent)
  const entry = () => (STATUS[props.kind] as Table)[props.value]
  return (
    <StatusChip tone={toneFor(entry()?.[1] ?? 'neutral')} class={props.class}>
      {props.label ?? entry()?.[0](copy) ?? props.value}
    </StatusChip>
  )
}
