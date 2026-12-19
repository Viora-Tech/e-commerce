import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { isUnsure } from '@/lib/api-error'
import { useCan } from './use-member'
import { usePolling } from './use-polling'

const POLL_MS = 60_000

/** May the member open the feed? The same three permissions as the admin's bell. */
export function useMayReadActivity(): boolean {
  const can = useCan()
  return can('orders.read') || can('inventory.read') || can('content.read')
}

/** What needs someone and what just happened: the admin bell's own feed. */
export function useActivity(enabled = true) {
  const poll = usePolling(POLL_MS)
  return useQuery({
    queryKey: ['activity'],
    queryFn: () => api.activity.feed(),
    enabled,
    refetchInterval: (q) => (q.state.error && !isUnsure(q.state.error) ? false : poll),
  })
}
