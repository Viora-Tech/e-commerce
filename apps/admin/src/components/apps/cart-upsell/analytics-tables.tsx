'use client'

import type { CartUpsellPeriod } from '@commerce/core'
import DataCard from '@/components/layout/data-card'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy, useFormat } from '@/hooks/use-copy'

type AnalyticsTablesProps = { period: CartUpsellPeriod }

const CELL = 'px-3 py-2 text-right tabular-nums'
const HEAD = 'px-3 py-2 text-right text-caption font-medium text-muted-foreground'

/** Added revenue per source, the two A/B versions side by side, and the days of the period. */
export default function AnalyticsTables({ period: p }: AnalyticsTablesProps) {
  // Hooks
  const { analytics: copy } = useCopy(cartUpsellExtrasContent)
  const format = useFormat()

  // Render logic
  const hasB = p.byArm.b.opens > 0 || p.byArm.b.adds > 0
  const days = p.days.filter((d) => d.opens > 0 || d.adds > 0 || d.revenuePaise > 0)
  return (
    <>
      <DataCard title={copy.bySource}>
        {p.bySource.length === 0 ? (
          <p className="text-body text-muted-foreground">{copy.noData}</p>
        ) : (
          <table className="w-full text-body">
            <thead>
              <tr className="border-b border-line">
                <th className={`${HEAD} text-left`}>{copy.source}</th>
                <th className={HEAD}>{copy.adds}</th>
                <th className={HEAD}>{copy.orders}</th>
                <th className={HEAD}>{copy.revenue}</th>
              </tr>
            </thead>
            <tbody>
              {p.bySource.map((s) => (
                <tr key={s.source} className="border-b border-line last:border-0">
                  <td className="px-3 py-2">{copy.sources[s.source] ?? s.source}</td>
                  <td className={CELL}>{format.number(s.adds)}</td>
                  <td className={CELL}>{format.number(s.orders)}</td>
                  <td className={CELL}>{format.moneyWhole(s.revenuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DataCard>
      {hasB ? (
        <DataCard title={copy.byVersion}>
          <table className="w-full text-body">
            <thead>
              <tr className="border-b border-line">
                <th className={`${HEAD} text-left`} />
                <th className={HEAD}>{copy.opens}</th>
                <th className={HEAD}>{copy.adds}</th>
                <th className={HEAD}>{copy.orders}</th>
                <th className={HEAD}>{copy.revenue}</th>
              </tr>
            </thead>
            <tbody>
              {(['a', 'b'] as const).map((arm) => (
                <tr key={arm} className="border-b border-line last:border-0">
                  <td className="px-3 py-2">{arm === 'a' ? copy.versionA : copy.versionB}</td>
                  <td className={CELL}>{format.number(p.byArm[arm].opens)}</td>
                  <td className={CELL}>{format.number(p.byArm[arm].adds)}</td>
                  <td className={CELL}>{format.number(p.byArm[arm].orders)}</td>
                  <td className={CELL}>{format.moneyWhole(p.byArm[arm].revenuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      ) : null}
      <DataCard title={copy.daily}>
        {days.length === 0 ? (
          <p className="text-body text-muted-foreground">{copy.noData}</p>
        ) : (
          <table className="w-full text-body">
            <thead>
              <tr className="border-b border-line">
                <th className={`${HEAD} text-left`}>{copy.day}</th>
                <th className={HEAD}>{copy.opens}</th>
                <th className={HEAD}>{copy.adds}</th>
                <th className={HEAD}>{copy.revenue}</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-b border-line last:border-0">
                  <td className="px-3 py-2">{format.date(`${d.day}T12:00:00+05:30`)}</td>
                  <td className={CELL}>{format.number(d.opens)}</td>
                  <td className={CELL}>{format.number(d.adds)}</td>
                  <td className={CELL}>{format.moneyWhole(d.revenuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DataCard>
    </>
  )
}
