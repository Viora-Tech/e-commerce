/** The rules of the recent searches list, apart from where it is kept. */

/** The keychain keeps small values only (about 2 KB). */
export const RECENT_MAX = 6
export const TERM_MAX = 60

/** Puts a term first. "kav" typed on the way to "kavya" makes way for it, whatever the case. */
export function addRecent(list: string[], raw: string): string[] {
  const term = raw.trim().replace(/\s+/g, ' ')
  if (!term || term.length > TERM_MAX) return list
  const key = term.toLowerCase()
  return [term, ...list.filter((t) => !key.startsWith(t.toLowerCase()))].slice(0, RECENT_MAX)
}

export type RecentCache = { store: string | null; terms: string[] }

export const NO_RECENT: RecentCache = { store: null, terms: [] }

/** What was saved, or nothing when it cannot be read. */
export function parseRecent(saved: string | null): RecentCache {
  if (!saved) return NO_RECENT
  try {
    const read = JSON.parse(saved) as Partial<RecentCache>
    if (typeof read.store !== 'string' || !Array.isArray(read.terms)) return NO_RECENT
    const terms = read.terms.filter((t): t is string => typeof t === 'string')
    return { store: read.store, terms: terms.slice(0, RECENT_MAX) }
  } catch {
    return NO_RECENT
  }
}
