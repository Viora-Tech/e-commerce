import { kept } from './kept'

/** What just worked; the overlay finds its words in data/success.ts. */
export type SuccessKey =
  | 'shipped'
  | 'orderMade'
  | 'orderPaid'
  | 'markedPaid'
  | 'refunded'
  | 'saved'
  | 'renamed'
  | 'stockSaved'
  | 'deleted'

export type SuccessNote = { id: number; key: SuccessKey; vars: Record<string, string | number> }

/** How long the tick stays before it closes by itself. */
export const SUCCESS_MS = 2000

const THIS_PHONE = 'phone'

/** The success tick over any page (components/success-overlay.tsx); null when none shows. */
export const successNote = kept<SuccessNote | null>(null)

let last = 0

/** Shows the tick with its message; a new one replaces the one on screen. */
export function showSuccess(key: SuccessKey, vars: Record<string, string | number> = {}): void {
  last += 1
  const note = { id: last, key, vars }
  successNote.update(THIS_PHONE, () => note)
}

/** Closes the tick, unless a newer one has taken its place meanwhile. */
export function hideSuccess(id: number): void {
  if (successNote.get(THIS_PHONE)?.id === id) successNote.clear(THIS_PHONE)
}

/** The tick on screen now, for useKept. */
export const SUCCESS_ID = THIS_PHONE

/** Which words a saved product gets: only the name, only stock, or several changes. */
export function savedKey(changes: {
  title: unknown
  live: boolean | null
  prices: readonly unknown[]
  stock: readonly unknown[]
}): SuccessKey {
  const others = changes.live !== null || changes.prices.length > 0
  if (changes.title && !others && changes.stock.length === 0) return 'renamed'
  if (!changes.title && !others && changes.stock.length > 0) return 'stockSaved'
  return 'saved'
}
