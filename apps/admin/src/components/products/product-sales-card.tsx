'use client'

import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import LoadFailed from '@/components/states/load-failed'
import { productFormContent } from '@/data/product-form'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

type Sales = Awaited<ReturnType<typeof api.products.sales>>

type ProductSalesCardProps = {
  productId: string
  /** The orders list's Product filter matches line titles, so the link filters by it. */
  productTitle: string
}

/** The orders list filtered to this product over the card's window (`date=90d`). */
function ordersHref(title: string): string {
  const params = new URLSearchParams({ product: title.trim(), date: '90d' })
  return `${routes.orders.list()}?${params.toString()}`
}

/**
 * Analytics › Sales by product over the same 90 days. Reports take no product filter yet, so it
 * opens the whole list, with this product among the rows.
 */
const DETAILS_HREF = `${routes.analytics.report('sales-by-product')}?range=90d`

const LINK = 'text-caption text-primary hover:underline'

const SPARK_W = 200
const SPARK_H = 40

/** The sparkline's points in its 200 x 40 box: highest day near the top, 0 on the floor. */
function sparkPoints(values: readonly number[]): string {
  const max = Math.max(...values, 0)
  const step = values.length > 1 ? SPARK_W / (values.length - 1) : 0
  const y = (v: number) => (SPARK_H - 2 - (max > 0 ? (v / max) * (SPARK_H - 6) : 0)).toFixed(1)
  return values.map((v, i) => `${(i * step).toFixed(1)},${y(v)}`).join(' ')
}

/**
 * Shopify's "Sales" card (#56): the product's net sales over 90 days in large type, a sparkline
 * of net sales per day, units and buyers, and links to the report and the orders. Same rules as
 * the reports: no drafts, test or cancelled orders.
 */
export default function ProductSalesCard({ productId, productTitle }: ProductSalesCardProps) {
  // Hooks
  const { sales: copy } = useCopy(productFormContent)
  const fmt = useFormat()
  const {
    data: sales,
    failed,
    retry,
  } = useLoad<Sales>(() => api.products.sales({ productId }), [productId])

  // Early returns
  // A role without sales access sees no card, as before; any other failure offers Try again.
  if (failed === 'no-access') return null

  // Render logic
  const days = sales?.days ?? 90

  return (
    <DataCard title={copy.heading}>
      {failed ? (
        <LoadFailed failed={failed} onRetry={retry} size="inline" />
      ) : sales === null ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-10" />
          <Skeleton className="h-4 w-48" />
        </div>
      ) : sales.orders === 0 ? (
        <EmptyState variant="inline" heading={copy.empty} body={copy.emptyNote} />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-stat-md text-ink-strong tabular-nums">
            {fmt.moneyWhole(sales.netPaise)}
          </p>
          <Sparkline values={sales.daily.map((d) => d.netPaise)} label={copy.chart(days)} />
          <p className="text-caption text-muted-foreground">
            {copy.summary(
              fmt.number(sales.units),
              sales.units,
              fmt.number(sales.buyers),
              sales.buyers,
              days,
            )}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Link href={DETAILS_HREF} className={LINK}>
              {copy.viewDetails}
            </Link>
            {productTitle.trim() ? (
              <Link href={ordersHref(productTitle)} className={LINK}>
                {copy.viewOrders(sales.orders)}
              </Link>
            ) : null}
          </div>
        </div>
      )}
    </DataCard>
  )
}

type SparklineProps = {
  /** Net sales per day, oldest first. */
  values: number[]
  label: string
}

/** A small area line of the window: no axes, flat on days without sales. */
function Sparkline({ values, label }: SparklineProps) {
  const width = SPARK_W
  const height = SPARK_H
  const points = sparkPoints(values)
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-10 w-full text-primary"
      role="img"
      aria-label={label}
    >
      <polygon points={`0,${height} ${points} ${width},${height}`} className="fill-primary/10" />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
