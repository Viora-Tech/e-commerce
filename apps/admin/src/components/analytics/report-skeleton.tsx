import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageBody from '@/components/layout/page-body'

type ReportSkeletonProps = {
  /** Kept for callers: the slim bar draws one button either way. */
  actions?: number
  /** `controls`: the range and chart-shape row (a report). `note`: the snapshot banner (an AI answer). */
  lead?: 'controls' | 'note'
}

/**
 * One report while it loads (`report-view.tsx`, `answer-report-view.tsx`): the slim "Reports /
 * name" bar, the date pills or the snapshot note, the chart card at the chart's height (metric
 * line, total, 16rem plot) and the table card, beside the Controls panel on a report.
 */
export default function ReportSkeleton({ lead = 'controls' }: ReportSkeletonProps) {
  // Render logic
  return (
    <PageBody aria-busy="true">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <Skeleton className="h-5 w-64 max-w-full" />
        <Skeleton className="h-8 w-32 rounded-lg" />
      </div>
      {lead === 'controls' ? (
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 w-28 rounded-lg" />
          <Skeleton className="h-7 w-36 rounded-lg" />
          <Skeleton className="ml-auto h-7 w-24 rounded-lg" />
        </div>
      ) : (
        <Skeleton className="h-16 w-full rounded-lg" />
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <DataCard
            meta={<Skeleton className="h-3 w-24" />}
            title={<Skeleton className="h-5 w-32" />}
          >
            <Skeleton className="h-[16rem] w-full" />
          </DataCard>
          <DataCardSkeleton fields={0} lines={8} />
        </div>
        {lead === 'controls' ? <Skeleton className="hidden h-80 rounded-xl lg:block" /> : null}
      </div>
    </PageBody>
  )
}
