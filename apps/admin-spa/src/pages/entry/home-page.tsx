import { homeQuery } from '@spa/lib/home-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import DashboardPage from '@/components/home/dashboard-page'

/** Home: the Next page's DashboardPage, unchanged. */
export default function HomePage() {
  // Hooks
  const { data } = useSuspenseQuery(homeQuery())

  // Render logic
  return <DashboardPage {...data} />
}
