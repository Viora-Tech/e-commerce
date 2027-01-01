import CopyButton from '@/components/fields/copy-button'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { courierRechargesContent } from '@/data/courier-recharges'
import type { api } from '@/lib/api-client'
import type { Formatters } from '@/lib/format'

type Copy = typeof courierRechargesContent

/** One row of Shipments › Weight disputes. */
export type WeightDisputeRow = Awaited<
  ReturnType<typeof api.shipments.weightDisputes>
>['items'][number]

/**
 * Weight disputes columns: the order, the AWB to copy, the courier, sent against charged
 * weight, the extra ₹ and when the courier charged it.
 */
export function weightDisputeColumns(
  copy: Copy,
  fmt: Formatters,
  courierName: (id: string) => string,
): ResourceColumnSpec<WeightDisputeRow>[] {
  const c = copy.disputes
  const weight = (grams: number | null) => (grams ? copy.kg(grams) : c.unknown)
  return [
    {
      id: 'order',
      title: c.columns.order,
      hideable: false,
      sortValue: (r) => r.orderNumber,
      className: 'w-32',
      render: (r) => (
        <span className="flex flex-col text-left">
          <span className="font-medium text-ink-strong tabular-nums">#{r.orderNumber}</span>
          <span className="line-clamp-1 text-caption text-muted-foreground">
            {r.shipToName ?? ''}
          </span>
        </span>
      ),
    },
    {
      id: 'awb',
      title: c.columns.awb,
      render: (r) => (
        <span className="flex items-center gap-1.5">
          <code className="text-ink-strong tabular-nums">{r.waybill}</code>
          <CopyButton value={r.waybill} what={c.columns.awb} />
        </span>
      ),
    },
    {
      id: 'courier',
      title: c.columns.courier,
      render: (r) => (
        <span className="flex flex-col text-left">
          <span>{courierName(r.provider)}</span>
          <span className="text-caption text-muted-foreground">
            {copy.note.zoneMode(r.billedZone, r.billedMode)}
          </span>
        </span>
      ),
    },
    {
      id: 'weight',
      title: c.columns.weight,
      sortValue: (r) => r.weightUpGrams,
      render: (r) => (
        <span className="tabular-nums">
          {c.weightLine(weight(r.weightGrams), weight(r.chargedWeightGrams))}
        </span>
      ),
    },
    {
      id: 'extra',
      title: c.columns.extra,
      sortValue: (r) => r.extraPaise,
      align: 'end',
      render: (r) => (
        <span className="font-medium text-ink-strong tabular-nums">
          {r.extraPaise > 0 ? copy.note.extra(fmt.money(r.extraPaise)) : c.unknown}
        </span>
      ),
    },
    {
      id: 'charged',
      title: c.columns.charged,
      sortValue: (r) => (r.billedAt ? new Date(r.billedAt) : null),
      render: (r) => (
        <span className="tabular-nums">{r.billedAt ? fmt.dateTime(r.billedAt) : c.unknown}</span>
      ),
    },
  ]
}
