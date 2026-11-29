'use client'

import { ArrowLeftRight, ShoppingCart } from '@commerce/ui/icons'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import IconBadge from '@/components/layout/icon-badge'
import StatusChip from '@/components/layout/status-chip'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import CartRowActions, { type CartAction } from './cart-row-actions'

export type CartRow = {
  id: string
  name: string
  role: 'a' | 'b' | null
  live: boolean
  trafficPercent: number | null
}

export type CartRowStats = Record<string, { opens: number; orders: number; revenuePaise: number }>

type CartsTableProps = {
  rows: CartRow[]
  stats: CartRowStats
  /** The live table (status chips, Take off store) or the drafts table (Make live, Delete). */
  kind: 'live' | 'draft'
  /** A cart is live and no test runs: draft rows offer "Test against the live cart". */
  canTest: boolean
  /** A test is running: the main cart's chip says so. */
  testing: boolean
  busy: boolean
  onAction: (action: CartAction, row: CartRow) => void
}

const HEAD = 'h-9 px-3 text-caption font-medium text-muted-foreground'
const CELL = 'px-3 py-2.5 text-body'

/**
 * Upcart's carts table: the cart's name (with a Live or Test chip on the live table), cart
 * opens, cart conversion (orders with an add per open) and added revenue for the picked period,
 * then the row's icon actions and its main button.
 */
export default function CartsTable({
  rows,
  stats,
  kind,
  canTest,
  testing,
  busy,
  onAction,
}: CartsTableProps) {
  // Hooks
  const copy = useCopy(cartUpsellCartsContent)
  const f = useFormat()

  // Helpers
  const chip = (r: CartRow) => {
    if (kind !== 'live') return null
    if (r.role === 'b') {
      return <StatusChip tone="info">{copy.badge.test(r.trafficPercent ?? 50)}</StatusChip>
    }
    return (
      <StatusChip tone={testing ? 'info' : 'success'}>
        {testing ? copy.badge.control : copy.badge.main}
      </StatusChip>
    )
  }

  // Render logic
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={HEAD}>{copy.columns.name}</TableHead>
            <TableHead className={HEAD}>{copy.columns.opens}</TableHead>
            <TableHead className={HEAD}>{copy.columns.conversion}</TableHead>
            <TableHead className={HEAD}>{copy.columns.revenue}</TableHead>
            <TableHead className={`${HEAD} text-right`}>
              <span className="sr-only">{copy.columns.actions}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const s = stats[r.id]
            const rate = s && s.opens > 0 ? (s.orders / s.opens) * 100 : null
            return (
              <TableRow key={r.id}>
                <TableCell className={`${CELL} max-w-[16rem]`}>
                  <div className="flex min-w-0 items-center gap-2">
                    {r.role === 'b' ? (
                      <IconBadge icon={ArrowLeftRight} tone={TILE.ab} size="sm" />
                    ) : (
                      <IconBadge icon={ShoppingCart} tone={TILE.carts} size="sm" />
                    )}
                    <span className="truncate font-medium text-ink-strong">{r.name}</span>
                    {chip(r)}
                  </div>
                </TableCell>
                <TableCell className={`${CELL} tabular-nums`}>
                  {s?.opens ? f.number(s.opens) : '—'}
                </TableCell>
                <TableCell className={`${CELL} tabular-nums`}>
                  {rate === null ? '—' : rate.toFixed(1)}
                </TableCell>
                <TableCell className={`${CELL} tabular-nums`}>
                  {s?.revenuePaise ? f.moneyWhole(s.revenuePaise) : '—'}
                </TableCell>
                <TableCell className={`${CELL} text-right`}>
                  <CartRowActions
                    row={r}
                    kind={kind}
                    canTest={canTest}
                    busy={busy}
                    onAction={(a) => onAction(a, r)}
                  />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
