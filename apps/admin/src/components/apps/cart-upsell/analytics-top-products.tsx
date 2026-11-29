'use client'

import { cartUpsellAnalyticsContent } from '@/data/cart-upsell-analytics'
import { useCopy, useFormat } from '@/hooks/use-copy'

type AnalyticsTopProductsProps = {
  rows: { productId: string; title: string; orders: number; revenuePaise: number }[]
}

/** Upcart's "Top performing products": the products the cart's adds sold most of. */
export default function AnalyticsTopProducts({ rows }: AnalyticsTopProductsProps) {
  // Hooks
  const { top: copy } = useCopy(cartUpsellAnalyticsContent)
  const f = useFormat()

  // Render logic
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4">
      <h2 className="text-body-strong">{copy.title}</h2>
      {rows.length === 0 ? (
        <p className="text-body text-muted-foreground">{copy.empty}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-line">
          {rows.map((r) => (
            <li key={r.productId} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate text-body">{r.title}</span>
              <span className="text-caption text-muted-foreground">{copy.orders(r.orders)}</span>
              <span className="w-24 text-right text-body tabular-nums">
                {f.moneyWhole(r.revenuePaise)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
