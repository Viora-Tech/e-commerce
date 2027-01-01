import { FileText } from '@commerce/ui/icons'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import { analyticsContent } from '@/data/analytics'

const ROWS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10']

/**
 * Analytics, Reports while it loads (`reports-home.tsx`): the slim "Reports" bar, then the one
 * table card with its search row, grey header and rows.
 */
export default function ReportsHomeSkeleton() {
  // Render logic
  return (
    <PageBody aria-busy="true">
      <div className="flex min-h-8 items-center gap-2 text-body">
        <FileText aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="font-semibold text-ink-strong">{analyticsContent.reports.title}</span>
      </div>
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="border-b p-2">
          <Skeleton className="h-8 w-full rounded-md" />
        </div>
        <div className="h-9 bg-muted/60" />
        {ROWS.map((id) => (
          <div key={id} className="flex h-9 items-center gap-6 border-t px-3">
            <Skeleton className="h-3.5 w-56" />
            <Skeleton className="ml-auto h-3.5 w-20" />
            <Skeleton className="h-3.5 w-20" />
          </div>
        ))}
      </div>
    </PageBody>
  )
}
