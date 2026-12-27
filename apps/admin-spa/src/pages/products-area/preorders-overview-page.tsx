import { preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PreordersOverview from '@/components/preorders/preorders-overview'

/** Pre-orders: the Next page's PreordersOverview, unchanged. */
export default function PreordersOverviewPage() {
  // Hooks
  const { data } = useSuspenseQuery(preordersOverviewQuery())

  // Render logic
  return <PreordersOverview overview={data} />
}
