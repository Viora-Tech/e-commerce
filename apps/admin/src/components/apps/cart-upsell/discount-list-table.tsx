'use client'

import type { AppDiscountForm } from '@commerce/core/cart-upsell'
import { BadgePercent, Gift, Pencil, Trash2, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { rewardText, whenText } from './discount-describe'

export type AppDiscountListRow = {
  id: string
  title: string
  code: string | null
  live: boolean
  form: AppDiscountForm
  usedCount: number
}

type DiscountListTableProps = {
  rows: AppDiscountListRow[]
  busy: boolean
  onLive: (row: AppDiscountListRow, live: boolean) => void
  onDelete: (row: AppDiscountListRow) => void
}

const HEAD = 'h-9 px-3 text-caption font-medium text-muted-foreground'
const CELL = 'px-3 py-2.5 text-body'
const EDIT = '/apps/cart-upsell/discounts'

/** The app's discounts as rows: name and code, reward, when it applies, times used, actions. */
export default function DiscountListTable({
  rows,
  busy,
  onLive,
  onDelete,
}: DiscountListTableProps) {
  // Hooks
  const copy = useCopy(cartUpsellDiscountsContent)
  const f = useFormat()

  // Render logic
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={HEAD}>{copy.columns.title}</TableHead>
            <TableHead className={HEAD}>{copy.columns.reward}</TableHead>
            <TableHead className={HEAD}>{copy.columns.when}</TableHead>
            <TableHead className={HEAD}>{copy.columns.used}</TableHead>
            <TableHead className={HEAD}>
              <span className="sr-only">{copy.actions.edit}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className={`${CELL} max-w-[16rem]`}>
                <div className="flex min-w-0 items-center gap-2">
                  <RewardTile kind={r.form.reward.kind} />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink-strong">{r.title}</p>
                    {r.code ? (
                      <p className="font-mono text-caption text-muted-foreground">{r.code}</p>
                    ) : null}
                  </div>
                </div>
              </TableCell>
              <TableCell className={CELL}>{rewardText(r.form.reward, copy.describe, f)}</TableCell>
              <TableCell className={`${CELL} text-muted-foreground`}>
                {whenText(r.form, copy.describe, f)}
              </TableCell>
              <TableCell className={`${CELL} tabular-nums`}>{f.number(r.usedCount)}</TableCell>
              <TableCell className={`${CELL} text-right`}>
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={copy.actions.edit}
                    nativeButton={false}
                    render={<Link href={`${EDIT}/${r.id}`} />}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => onLive(r, !r.live)}
                  >
                    {r.live ? copy.actions.unpublish : copy.actions.publish}
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={copy.actions.delete}
                    disabled={busy}
                    className="text-danger hover:text-danger"
                    onClick={() => onDelete(r)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** The row's tile: free shipping is shipping (teal), a gift is a gift (pink), money off is a discount. */
function RewardTile({ kind }: { kind: AppDiscountForm['reward']['kind'] }) {
  if (kind === 'freeShipping') return <IconBadge icon={Truck} tone={TILE.shipping} size="sm" />
  if (kind === 'gift') return <IconBadge icon={Gift} tone={TILE.gifts} size="sm" />
  return <IconBadge icon={BadgePercent} tone={TILE.discounts} size="sm" />
}
