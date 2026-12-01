import { BarChart3 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import { analyticsContent } from '@/data/analytics'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { DASH_CARD, DASH_TITLE } from './analytics-styles'

const METRICS = ['m1', 'm2', 'm3', 'm4']
const CARDS = ['c1', 'c2', 'c3', 'c4']

/**
 * The Analytics dashboard while it loads, in its own shape (`analytics-overview.tsx`): the slim
 * title bar, the date and compare pills, four metric cards, the total sales chart beside its
 * breakdown, then a row of three cards.
 */
export default function AnalyticsSkeleton() {
  // Render logic
  return (
    <PageBody aria-busy="true">
      <div className="flex min-h-8 items-center gap-2 text-body">
        <BarChart3 aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="font-semibold text-ink-strong">{analyticsContent.title}</span>
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-7 w-28 rounded-lg" />
        <Skeleton className="h-7 w-36 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {METRICS.map((id) => (
          <div key={id} className={cn(DASH_CARD, 'h-[3.75rem] py-3')}>
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-14" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className={cn(DASH_CARD, 'lg:col-span-2')}>
          <span className={DASH_TITLE}>{analyticsDashboardContent.cards.totalSales.title}</span>
          <Skeleton className="h-[16rem] w-full" />
        </div>
        {CARDS.map((id) => (
          <div key={id} className={cn(DASH_CARD, 'min-h-[13rem]')}>
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-full min-h-[9rem] w-full" />
          </div>
        ))}
      </div>
    </PageBody>
  )
}
