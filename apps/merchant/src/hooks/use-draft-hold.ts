import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { holdUntil, liveHold } from '@/lib/draft-hold'
import { tapHaptic } from '@/lib/motion'
import { queryClient } from '@/lib/query-client'
import { useOnce } from './use-once'

type Words = { failed: string; releaseFailed: string; queued: string }

/**
 * "Keep the items for Riya": holds them until tomorrow, 6 pm, or lets them go. Asking twice is
 * safe, the store keeps one hold per draft; the switch always shows what the store has.
 */
export function useDraftHold(id: string, reservedUntil: Date | string | null, words: Words) {
  const { busy, run } = useOnce()
  const [error, setError] = useState<string | null>(null)

  const set = (on: boolean) =>
    run(async () => {
      setError(null)
      try {
        if (on) await api.orders.reserveDraft({ id, until: holdUntil().toISOString() })
        else await api.orders.releaseDraft({ id })
        tapHaptic()
      } catch (err) {
        const fallback = on ? words.failed : words.releaseFailed
        setError(isQueued(err) ? words.queued : (errorMessage(err) ?? fallback))
      }
      await queryClient
        .invalidateQueries({ queryKey: ['drafts', 'get', id] })
        .catch(() => undefined)
    })

  return { until: liveHold(reservedUntil), busy, error, set }
}
