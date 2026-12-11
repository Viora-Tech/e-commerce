'use client'

import { orderDetailContent } from '@/data/order-detail'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { methodLabel, type OrderDetail, type OrderPayment } from './order-detail-types'

type ForeignPaymentLinesProps = {
  order: OrderDetail
}

/** A payment in another currency that took money, with what landed worked out (api getOrder). */
function landed(payments: OrderPayment[]) {
  return payments.flatMap((p) =>
    p.received && p.amountMinor !== null ? [{ ...p, received: p.received, minor: p.amountMinor }] : [],
  )
}

/**
 * Markets: under the Payment card's bill, what a shopper paying in another currency paid ("Paid
 * £122.99") and what really landed from the gateway: its converted rupee amount less its fee and
 * the GST on it, or "≈ … estimated" from our rupee figure and the fee card's international rate
 * until the gateway reports (core order/profit.ts paymentReceived).
 */
export default function ForeignPaymentLines({ order }: ForeignPaymentLinesProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const fmt = useFormat()

  // Early returns
  const rows = landed(order.payments)
  if (rows.length === 0) return null

  // Render logic
  const f = copy.payment.foreign

  return (
    <div className="flex flex-col gap-2">
      {rows.map((p) => {
        const r = p.received
        const gateway = methodLabel(p.provider, copy)
        const parts = [
          fmt.money(r.receivedPaise),
          gateway,
          fmt.money(r.basePaise),
          fmt.money(r.feeBeforeGstPaise),
          fmt.money(r.feeGstPaise),
        ] as const
        return (
          <div key={p.id} className="flex flex-col gap-0.5">
            <p className="text-body font-medium tabular-nums">{f.paid(fmt.moneyIn(p.minor, p.currency))}</p>
            <p
              className="text-caption text-muted-foreground tabular-nums"
              title={r.estimated ? f.estimatedHelp : undefined}
            >
              {r.estimated ? f.estimated(...parts) : f.received(...parts)}
            </p>
            {r.feeSource === 'missing' ? (
              <p className="text-caption text-muted-foreground">{f.noRate}</p>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
