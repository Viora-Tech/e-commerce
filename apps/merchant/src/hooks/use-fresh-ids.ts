import { useEffect, useState } from 'react'

type Seen = { key: string; ids: Set<string> }

const NONE: ReadonlySet<string> = new Set()

/**
 * Which rows just arrived at the top of a list since it was last shown, e.g. a new order after a
 * refetch, so they can slide in with a short highlight. The first load, a new `listKey` (another
 * tab) and rows added at the end ("Show more") never count as new.
 */
export function useFreshIds(ids: string[], listKey: string, ready: boolean): ReadonlySet<string> {
  const [seen, setSeen] = useState<Seen | null>(null)
  const signature = ids.join(',')

  useEffect(() => {
    if (!ready) return
    const now = signature ? signature.split(',') : []
    setSeen((prev) =>
      prev && prev.key === listKey
        ? { key: listKey, ids: new Set([...prev.ids, ...now]) }
        : { key: listKey, ids: new Set(now) },
    )
  }, [signature, listKey, ready])

  if (!ready || !seen || seen.key !== listKey) return NONE
  const fresh = new Set<string>()
  for (const id of ids) {
    if (seen.ids.has(id)) break
    fresh.add(id)
  }
  // Nothing in the list was seen before (the list was emptied and refilled): treat it as a reload.
  if (fresh.size === ids.length && seen.ids.size > 0) return NONE
  return fresh
}
