import ProductThumb from '@/components/products/product-thumb'
import StatusLabel from '@/components/status/status-label'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { serialsContent } from '@/data/serials'
import type { api } from '@/lib/api-client'
import type { Formatters } from '@/lib/format'
import { warrantyWords } from '@/lib/serial-warranty'

export type SerialRow = Awaited<ReturnType<typeof api.serials.list>>['rows'][number]

type TwoLinesProps = { top: string; under?: string | null; mono?: boolean }

/* A value with a quieter second line; both cut with an ellipsis so a row keeps its height. */
function TwoLines({ top, under, mono = false }: TwoLinesProps) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className={mono ? 'truncate font-mono text-body' : 'truncate text-body'} title={top}>
        {top}
      </span>
      {under ? (
        <span className="truncate text-caption text-muted-foreground" title={under}>
          {under}
        </span>
      ) : null}
    </span>
  )
}

/** "Hyperlight N · Black". */
export const unitName = (p: { title: string; variantTitle: string | null }) =>
  p.variantTitle ? `${p.title} · ${p.variantTitle}` : p.title

/** "Black · HL-N-BLK": on its own line, so a long product name never hides which one it is. */
const variantLine = (p: { variantTitle: string | null; sku: string | null }) =>
  [p.variantTitle, p.sku].filter(Boolean).join(' · ') || null

/** Columns of Stock › Serial numbers. */
export const serialColumns = (
  copy: typeof serialsContent,
  fmt: Formatters,
): ResourceColumnSpec<SerialRow>[] => [
  {
    id: 'product',
    title: copy.columns.product,
    hideable: false,
    minWidth: 16,
    render: (r) => (
      <span className="flex min-w-0 items-center gap-3">
        <ProductThumb url={r.product.imageUrl} />
        <TwoLines top={r.product.title} under={variantLine(r.product)} />
      </span>
    ),
  },
  {
    id: 'serial',
    title: copy.columns.serial,
    sortValue: (r) => r.serial,
    sortLabels: { asc: copy.sort.az, desc: copy.sort.za, first: 'asc' },
    hideable: false,
    minWidth: 11,
    render: (r) => <TwoLines top={r.serial} mono />,
  },
  {
    id: 'cameIn',
    title: copy.columns.cameIn,
    sortTitle: copy.sort.added,
    sortRank: 0,
    sortValue: (r) => new Date(r.addedAt),
    sortLabels: { asc: copy.sort.oldest, desc: copy.sort.newest },
    render: (r) =>
      r.cameInWith ? (
        <TwoLines
          top={copy.purchaseOrder(r.cameInWith.number)}
          under={fmt.date(r.cameInWith.receivedAt ?? r.addedAt)}
        />
      ) : (
        <TwoLines top={copy.addedByHand} under={fmt.date(r.addedAt)} />
      ),
  },
  {
    id: 'order',
    title: copy.columns.order,
    render: (r) =>
      r.order ? (
        <TwoLines
          top={copy.orderNumber(r.order.number)}
          under={r.replaces ? copy.replaces(r.replaces.serial) : r.order.customerName}
        />
      ) : (
        <span className="text-muted-foreground-soft">{copy.none}</span>
      ),
  },
  {
    id: 'warranty',
    title: copy.columns.warranty,
    minWidth: 9,
    render: (r) => {
      const words = warrantyWords(r.warranty, copy.warranty, fmt)
      return <TwoLines top={words.text} under={words.note} />
    },
  },
  {
    id: 'status',
    title: copy.columns.status,
    render: (r) => <StatusLabel kind="serial" value={r.status} variant="soft" />,
  },
]
