import type { serialsContent } from '@/data/serials'
import type { api } from '@/lib/api-client'
import type { Formatters } from '@/lib/format'

type Warranty = Awaited<ReturnType<typeof api.serials.list>>['rows'][number]['warranty']

/**
 * A unit's warranty in plain words: one line, and a second with the day it ends. Only what is
 * known is said: no warranty set, not sold yet and "Not known" each have their own words.
 */
export function warrantyWords(
  warranty: Warranty,
  copy: typeof serialsContent.warranty,
  fmt: Pick<Formatters, 'date'>,
): { text: string; note: string | null } {
  const ends = warranty.endsAt ? fmt.date(warranty.endsAt) : null
  switch (warranty.state) {
    case 'covered': {
      const days = warranty.daysLeft ?? 0
      return {
        text: days > 0 ? copy.left(days) : copy.lastDay,
        note: ends ? copy.until(ends) : null,
      }
    }
    case 'ended':
      return { text: copy.ended, note: ends ? copy.endedOn(ends) : null }
    case 'not_sold':
      return { text: copy.starts, note: null }
    case 'none':
      return { text: copy.none, note: null }
    default:
      return { text: copy.unknown, note: copy.unknownNote }
  }
}
