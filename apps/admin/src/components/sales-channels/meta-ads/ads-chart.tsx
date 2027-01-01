'use client'

import ChartLoading from '@/components/layout/chart-loading'
import DataCard from '@/components/layout/data-card'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { lazyPart } from '@/lib/lazy-part'

type AdsChartProps = {
  series: { day: string; salesPaise: number; spendWithGstPaise: number }[]
  salesPaise: number
  spendWithGstPaise: number
}

/* recharts is large: it loads only where a chart is drawn. */
const AdsChartPlot = lazyPart(() => import('./ads-chart-plot'), {
  ssr: false,
  loading: () => <ChartLoading />,
})

/** "Sales and ad spend by day" with its legend, Figma 1428:25331. */
export default function AdsChart({ series, salesPaise, spendWithGstPaise }: AdsChartProps) {
  // Hooks
  const { chart: copy } = useCopy(metaAdsContent)
  const f = useFormat()

  // Render logic
  const data = series.map((p) => ({
    label: f.day(`${p.day}T00:00:00+05:30`),
    sales: p.salesPaise,
    spend: p.spendWithGstPaise,
  }))
  const legend = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2 rounded-xs bg-chart-1" />
        {copy.sales}
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2 rounded-xs bg-chart-2" />
        {copy.spend}
      </span>
    </div>
  )

  return (
    <DataCard
      title={copy.title}
      subtitle={copy.sub(f.moneyWhole(salesPaise), f.moneyWhole(spendWithGstPaise))}
      action={<div className="hidden sm:block">{legend}</div>}
    >
      <div className="mb-3 sm:hidden">{legend}</div>
      <div className="h-[14rem] w-full">
        <AdsChartPlot
          data={data}
          salesLabel={copy.sales}
          spendLabel={copy.spend}
          formatValue={f.moneyCompact}
        />
      </div>
    </DataCard>
  )
}
