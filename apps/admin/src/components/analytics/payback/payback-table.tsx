import type { ReportRow } from '@commerce/api'
import { TableCell } from '@commerce/ui/shadcn/table'
import EmptyState from '@/components/layout/empty-state'
import StatusChip from '@/components/layout/status-chip'
import LinkRow from '@/components/table/link-row'
import SimpleTable, { type SimpleTableColumn } from '@/components/table/simple-table'
import { productPaybackContent } from '@/data/product-payback'
import { useCopy } from '@/hooks/use-copy'
import { formatCell } from '@/lib/report-format'
import { routes } from '@/lib/routes'
import PaybackBar from './payback-bar'
import {
  isLoss,
  isNoCost,
  isPaid,
  isSlow,
  type PaybackSort,
  type PaybackSortKey,
} from './payback-rows'
import PaybackSortHead from './payback-sort-head'

type PaybackTableProps = {
  rows: ReportRow[]
  sort: PaybackSort
  onSort: (column: PaybackSortKey) => void
}

const NUM = 'text-right tabular-nums'
const COUNTS = ['bought', 'sold', 'left'] as const
const MONEY = ['putIn', 'back', 'profitSoFar'] as const

/** Each sortable column's header in the copy. */
const LABEL_KEY = {
  product: 'product',
  bought: 'bought',
  sold: 'sold',
  left: 'left',
  putIn: 'putIn',
  back: 'back',
  profitSoFar: 'profit',
  payback: 'payback',
} as const satisfies Record<PaybackSortKey, keyof typeof productPaybackContent.columns>

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

/** One row per product: units, money in and back, the payback bar and its status; a row opens the product. */
export default function PaybackTable({ rows, sort, onSort }: PaybackTableProps) {
  // Hooks
  const copy = useCopy(productPaybackContent)

  // Helpers
  const labelOf = (key: PaybackSortKey) => copy.columns[LABEL_KEY[key]]
  const head = (key: PaybackSortKey, end = true): SimpleTableColumn => ({
    key,
    align: end ? 'end' : 'start',
    label: (
      <PaybackSortHead
        label={labelOf(key)}
        column={key}
        sort={sort}
        onSort={onSort}
        srLabel={copy.sortBy(labelOf(key))}
        end={end}
      />
    ),
  })

  // Early returns
  if (rows.length === 0) return <EmptyState variant="inline" body={copy.empty} />

  // Render logic
  const c = copy.columns
  const columns: SimpleTableColumn[] = [
    head('product', false),
    ...COUNTS.map((k) => head(k)),
    ...MONEY.map((k) => head(k)),
    head('payback'),
    { key: 'status', label: c.status },
  ]
  return (
    <SimpleTable density="compact" columns={columns} className="min-w-[56rem]">
      {rows.map((row) => (
        <LinkRow key={row.key} href={routes.products.detail(row.key)}>
          <TableCell className="max-w-[18rem] truncate font-medium">
            {String(row.values.product ?? '')}
          </TableCell>
          {COUNTS.map((k) => (
            <TableCell key={k} className={NUM}>
              {formatCell('count', row.values[k])}
            </TableCell>
          ))}
          {MONEY.map((k) => (
            <TableCell key={k} className={NUM}>
              {formatCell('money', row.values[k])}
            </TableCell>
          ))}
          <TableCell>
            {isNoCost(row) ? (
              <div className="flex justify-end" title={copy.noCostHelp}>
                <StatusChip tone="neutral">{copy.noCost}</StatusChip>
              </div>
            ) : (
              <PaybackBar value={num(row.values.payback)} />
            )}
          </TableCell>
          <TableCell>
            <div className="flex flex-wrap gap-1">
              {isPaid(row) ? (
                <span title={copy.paidBackHelp}>
                  <StatusChip tone="success">{copy.paidBack}</StatusChip>
                </span>
              ) : null}
              {isLoss(row) ? (
                <span title={copy.lossHelp}>
                  <StatusChip tone="danger">{copy.loss}</StatusChip>
                </span>
              ) : null}
              {isSlow(row) ? (
                <span title={copy.slowHelp}>
                  <StatusChip tone="attention">{copy.slow}</StatusChip>
                </span>
              ) : null}
              {row.values.estimated ? (
                <span title={copy.estimatedHelp}>
                  <StatusChip variant="outline" dot={false}>
                    {copy.estimated}
                  </StatusChip>
                </span>
              ) : null}
            </div>
          </TableCell>
        </LinkRow>
      ))}
    </SimpleTable>
  )
}
