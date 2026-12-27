import { rolloutPageQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import RolloutForm from '@/components/rollouts/rollout-form'

/** New rollout: the Next page's RolloutForm, unchanged. */
export default function RolloutNewPage() {
  // Hooks
  const { data } = useSuspenseQuery(rolloutPageQuery())

  // Render logic
  return <RolloutForm rollout={null} data={data} />
}
