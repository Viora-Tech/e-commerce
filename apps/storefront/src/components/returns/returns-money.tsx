import { formatPaise } from '@commerce/blocks'
import { returnsPageContent } from '@/data/returns-page'
import type { ReturnsItem, ReturnsKind, ReturnsOrderView } from '@/lib/returns-choices'
import { refundFeePaise } from '@/lib/returns-choices'
import { linesOf } from '@/lib/returns-draft'

type ReturnsMoneyProps = {
  kind: ReturnsKind
  picked: ReturnsItem[]
  fee: ReturnsOrderView['refundFee']
  /** For an exchange: the size or colour asked for. */
  swapTitle: string | null
}

const copy = returnsPageContent.review

/** Item price, the refund fee and what comes back (Figma 1418:398); the plan for a swap or claim. */
export default function ReturnsMoney({ kind, picked, fee, swapTitle }: ReturnsMoneyProps) {
  // Render logic
  const lines = linesOf(kind, picked)
  const goods = picked.reduce(
    (sum, i) => sum + i.pricePaise * (lines.find((l) => l.orderLineId === i.lineId)?.quantity ?? 1),
    0,
  )
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  const kept = kind === 'refund' ? refundFeePaise(fee, goods) : 0

  if (kind !== 'refund') {
    return (
      <p className="text-[0.875rem] text-ck-muted">
        {kind === 'exchange' && swapTitle ? copy.exchangeFor(swapTitle) : copy.warrantyHow}
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3 text-[0.875rem]">
      <div className="flex items-baseline justify-between gap-3">
        <span>{units === 1 ? copy.itemPrice : copy.itemsPrice(units)}</span>
        <span className="font-semibold tabular-nums">{formatPaise(goods)}</span>
      </div>
      {kept > 0 ? (
        <div className="flex items-baseline justify-between gap-3">
          <span>{fee.cod ? copy.fee : copy.feePercent(fee.prepaidPercent)}</span>
          <span className="font-semibold tabular-nums">−{formatPaise(kept)}</span>
        </div>
      ) : null}
      <span className="h-px bg-ck-line" />
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[0.9375rem] font-semibold">{copy.youGet}</span>
        <span className="text-[1.375rem] font-bold tabular-nums">{formatPaise(goods - kept)}</span>
      </div>
      <p className="text-[0.75rem] text-ck-muted">{copy.refundWhere}</p>
    </div>
  )
}
