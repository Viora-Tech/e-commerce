/** SOURCE OF TRUTH: filling the cart's suggestions past sold out products — WHAT: reads candidate ids source by source, checks them in batches and stops once enough can be bought or the cap is reached (`fillBuyable`) / WHY: sold out products at the front of the list must not leave the drawer short, and a cart must never read the whole catalogue. Pure: no database */

/** Candidates gathered before a check, so the usual cart needs one. */
const GATHER = 12
/** Products checked in one round of queries. */
export const CHECK_BATCH = 24
/** Most products checked for one cart: four rounds. */
export const MAX_CHECKED = 96

/**
 * The first `need` items `check` lets through, in candidate order. `sources` yields ids in
 * priority order and is read only as far as needed; an id counts once and `skip` never counts.
 */
export async function fillBuyable<T>(
  sources: AsyncIterator<string[]>,
  check: (ids: string[]) => Promise<T[]>,
  need: number,
  skip: ReadonlySet<string> = new Set(),
): Promise<T[]> {
  const seen = new Set(skip)
  const queue: string[] = []
  const out: T[] = []
  let exhausted = false
  for (let checked = 0; out.length < need && checked < MAX_CHECKED; ) {
    while (!exhausted && queue.length < GATHER) {
      const next = await sources.next()
      if (next.done) {
        exhausted = true
        break
      }
      for (const id of next.value) {
        if (seen.has(id)) continue
        seen.add(id)
        queue.push(id)
      }
    }
    const batch = queue.splice(0, CHECK_BATCH)
    if (batch.length === 0) break
    checked += batch.length
    out.push(...(await check(batch)))
  }
  return out.slice(0, need)
}
