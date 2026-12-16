'use client'

import TotalsList from '@/components/layout/totals-list'
import { orderReplacementContent } from '@/data/order-replacement'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { ReplacementView } from './use-order-replacement'

type ReplacementGstProps = {
  gst: NonNullable<ReplacementView['gst']>
  oldNumber: number
  newNumber: number
}

/**
 * The GST facts beside a replacement, for the owner and their accountant to decide: linking two
 * orders never makes, cancels or queues a GST document.
 */
export default function ReplacementGst({ gst, oldNumber, newNumber }: ReplacementGstProps) {
  // Hooks
  const { gst: copy } = useCopy(orderReplacementContent)
  const fmt = useFormat()

  // Helpers
  const issued = (number: string | null) => (number ? copy.issued(number) : copy.issuedNoNumber)

  // Render logic
  const { old, made } = gst
  const until = fmt.date(old.creditNoteUntil)
  return (
    <section className="flex flex-col gap-2 border-hairline border-t pt-3">
      <h3 className="text-body-strong">{copy.title}</h3>
      <TotalsList
        lines={[
          {
            label: copy.oldInvoice(oldNumber),
            value: old.invoice ? issued(old.invoice.number) : copy.noInvoice,
          },
          {
            label: copy.creditNote,
            value: old.creditNote ? issued(old.creditNote.number) : copy.noCreditNote,
          },
          {
            label: copy.lastDate,
            value: old.creditNotePassed ? copy.passed(until) : until,
            negative: old.creditNotePassed && !old.creditNote,
          },
          {
            label: copy.newInvoice(newNumber),
            value: made.state === 'issued' ? issued(made.number) : copy.made[made.state],
          },
        ]}
      />
      <p className="text-caption text-muted-foreground">{copy.advice}</p>
      {old.invoice ? null : (
        <p className="text-caption text-muted-foreground">{copy.fromSaleDate(oldNumber)}</p>
      )}
    </section>
  )
}
