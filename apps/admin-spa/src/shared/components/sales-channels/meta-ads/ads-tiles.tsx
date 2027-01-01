'use client'

import type { AdFigures } from '@commerce/core'
import StatStrip from '@/components/layout/stat-strip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { perRupeeText } from '@/lib/meta-ads'

type AdsTilesProps = {
  now: AdFigures
  before: AdFigures
  /** A campaign page: "Sales from this campaign" and its daily budget under the spend. */
  dailyBudgetPaise?: number | null
  campaign?: boolean
}

/** Percent change against the period before; null when there was nothing before. */
function adsTrend(now: number, before: number): number | null {
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 100)
}

/**
 * Ad spend (with GST, the billed amount in the note), sales from ads after refunds, return per
 * ₹1, cost per order and clicks, each against the period before.
 */
export default function AdsTiles({ now, before, dailyBudgetPaise, campaign }: AdsTilesProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Render logic
  const t = copy.tiles
  const per = perRupeeText(now.returnPerRupee, f.money, copy.none)
  const perClick =
    now.clicks > 0 ? f.money(Math.round(now.spendWithGstPaise / now.clicks)) : copy.none
  const pending =
    now.pendingOrders > 0
      ? ` · ${t.pendingNote(now.pendingOrders, f.moneyWhole(now.pendingPaise))}`
      : ''

  return (
    <StatStrip
      tiles={[
        {
          id: 'spend',
          label: t.spend,
          value: f.moneyWhole(now.spendWithGstPaise),
          trend: adsTrend(now.spendWithGstPaise, before.spendWithGstPaise),
          trendNote:
            campaign && dailyBudgetPaise
              ? t.budgetNote(f.moneyWhole(dailyBudgetPaise))
              : t.spendNote(f.moneyWhole(now.spendPaise)),
        },
        {
          id: 'sales',
          label: campaign ? t.campaignSales : t.sales,
          value: f.moneyWhole(now.salesPaise),
          trend: adsTrend(now.salesPaise, before.salesPaise),
          trendNote: `${t.salesNote(now.orders)}${pending}`,
        },
        {
          id: 'per-rupee',
          label: t.perRupee,
          value: per,
          trend:
            now.returnPerRupee !== null && before.returnPerRupee !== null
              ? adsTrend(now.returnPerRupee * 100, before.returnPerRupee * 100)
              : null,
          trendNote: t.perRupeeNote(per),
        },
        {
          id: 'cost',
          label: t.costPerOrder,
          value: now.costPerOrderPaise === null ? copy.none : f.moneyWhole(now.costPerOrderPaise),
          trend:
            now.costPerOrderPaise !== null && before.costPerOrderPaise !== null
              ? adsTrend(now.costPerOrderPaise, before.costPerOrderPaise)
              : null,
          trendNote: t.costNote,
          invert: true,
        },
        {
          id: 'clicks',
          label: t.clicks,
          value: f.number(now.clicks),
          trend: adsTrend(now.clicks, before.clicks),
          trendNote: t.clickNote(perClick),
        },
      ]}
    />
  )
}
