import { pendingShape } from '@spa/lib/pending-shape'
import DashboardSkeleton from '@/components/layout/dashboard-skeleton'
import DetailPageSkeleton from '@/components/layout/detail-page-skeleton'
import ListPageSkeleton from '@/components/layout/list-page-skeleton'
import PageBody from '@/components/layout/page-body'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { pagePrefixFor, pageTitleFor } from '@/data/layout'
import { useLocale } from '@/hooks/use-copy'
import { pageName } from '@/lib/page-names'

/**
 * The content panel's placeholder on the first load, shaped like the page the address opens and
 * drawn with the same parts as that page's own loading screen (ListPageSkeleton,
 * DetailPageSkeleton, DashboardSkeleton, SectionPageSkeleton), so when the shell is read and the
 * route's own loading screen takes over, nothing moves. Lists show their real title.
 */
export default function ShellPendingPage({ pathname }: { pathname: string }) {
  // Hooks
  const locale = useLocale()

  // Render logic
  const shape = pendingShape(pathname)
  if (shape.kind === 'dashboard') return <DashboardSkeleton />
  if (shape.kind === 'list') {
    const prefix = pagePrefixFor(pathname)
    const title = prefix ? pageName(prefix, pageTitleFor(pathname), locale) : undefined
    return <ListPageSkeleton title={title} actions={2} tiles={0} />
  }
  if (shape.kind === 'detail') {
    return shape.frame === 'order' ? (
      <DetailPageSkeleton frame="order" actions={3} main={4} side={3} />
    ) : (
      <DetailPageSkeleton frame={shape.frame} actions={2} main={3} side={2} />
    )
  }
  return (
    <PageBody width="settings">
      <SectionPageSkeleton />
    </PageBody>
  )
}
