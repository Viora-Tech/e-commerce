'use client'

import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import DateField from '@/components/fields/date-field'
import { gstInvoiceEditContent } from '@/data/gst-invoice-edit'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { formatDate } from '@/lib/format-date'

/** The days an invoice may be dated (from `gstInvoices.getEdit`). */
type InvoiceDateRange = NonNullable<Awaited<ReturnType<typeof api.gstInvoices.getEdit>>['dates']>

type InvoiceDateFieldProps = {
  id: string
  /** `YYYY-MM-DD` (IST). */
  value: string
  onChange: (value: string) => void
  range: InvoiceDateRange
  /** An extra line under the range, e.g. how to keep the old date. */
  note?: string | undefined
}

/** A `YYYY-MM-DD` day as "2 Dec 2026". */
const dayText = (day: string) => formatDate(`${day}T12:00:00+05:30`)

/**
 * The invoice date picker for "Edit invoice" and "Restore invoice": only the days between the
 * invoices before and after this number can be picked (owner, 3 Dec 2026), and the help text
 * says which days and why. The server checks the same window again.
 */
export default function InvoiceDateField({
  id,
  value,
  onChange,
  range,
  note,
}: InvoiceDateFieldProps) {
  // Hooks
  const copy = useCopy(gstInvoiceEditContent.dates)

  // Render logic
  const from = dayText(range.from)
  const to = dayText(range.to)
  const which = range.before ? (range.after ? 'both' : 'last') : range.after ? 'first' : 'alone'
  const help = range.from > range.to ? copy.none : copy.range[which](from, to)

  return (
    <Field>
      <FieldLabel htmlFor={id}>{copy.label}</FieldLabel>
      <DateField
        id={id}
        value={value}
        min={range.from}
        max={range.to}
        disabled={range.from > range.to}
        onChange={onChange}
      />
      <FieldDescription>{help}</FieldDescription>
      {note ? <FieldDescription>{note}</FieldDescription> : null}
    </Field>
  )
}
