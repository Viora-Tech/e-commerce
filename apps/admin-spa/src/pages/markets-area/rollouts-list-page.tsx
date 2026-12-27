import { rolloutsQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import RolloutsList from '@/components/rollouts/rollouts-list'

/** Rollouts: the Next page's RolloutsList, unchanged. */
export default function RolloutsListPage() {
  // Hooks
  const { data } = useSuspenseQuery(rolloutsQuery())

  // Render logic
  return <RolloutsList rollouts={data} />
}
