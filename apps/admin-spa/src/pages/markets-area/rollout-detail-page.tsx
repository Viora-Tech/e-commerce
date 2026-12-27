import { rolloutPageQuery, rolloutQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import RolloutForm from '@/components/rollouts/rollout-form'
import NotFoundPage from '../not-found-page'

/** One rollout: the Next page's RolloutForm, unchanged. */
export default function RolloutDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/markets/rollouts/$id/' })
  const { data: found } = useSuspenseQuery(rolloutQuery(id))
  const { data } = useSuspenseQuery(rolloutPageQuery())

  // Early returns
  if (!found) return <NotFoundPage />

  // Render logic
  const { rollout, results } = found
  return (
    <RolloutForm
      key={`${rollout.id}-${rollout.status}-${rollout.endsAt?.toISOString() ?? ''}`}
      rollout={rollout}
      data={data}
      results={results}
    />
  )
}
