import { dayKey } from '@commerce/dates'
import type { serialsContent } from '@/data/serials'
import type { api } from '@/lib/api-client'
import { downloadCsv, toCsv } from '@/lib/csv'

type Row = Awaited<ReturnType<typeof api.serials.exportRows>>[number]

const day = (at: Date | string | null) => (at ? dayKey(new Date(at)) : '')

/** One CSV line per unit, in the list's order. */
export function downloadSerialsCsv(rows: Row[], copy: typeof serialsContent) {
  downloadCsv(
    copy.exporting.filename,
    toCsv(
      [...copy.exporting.headers],
      rows.map((r) => [
        r.product,
        r.variant,
        r.sku,
        r.serial,
        copy.status[r.status],
        r.location,
        r.purchaseOrder,
        r.supplier,
        day(r.receivedAt),
        r.order,
        r.customer,
        day(r.soldAt),
        r.replacedBy,
        day(r.addedAt),
      ]),
    ),
  )
}
