/** SOURCE OF TRUTH: the app's list of scanned serials
 * WHAT:  What one read of a label does to the list (added, the same label still in view, a box
 *        scanned twice, the list is full, not a serial), undo, and which scans stay after a save.
 * WHY:   Boxes are scanned one after another with the camera open, so the same label is read many
 *        times a second and nothing may be counted twice or lost. Pure: no React, no network.
 * WHERE: hooks/use-serial-batch.ts (scan into stock, stock you already have).
 */
import { kept } from './kept'
import { cleanCode, codeSpellings } from './scan-code'

/** Serials one call may carry (SERIALS_PER_CALL in packages/api). */
export const SERIALS_MAX = 1000

/** A label seen again this soon is the same read, not a second box. */
export const REPEAT_MS = 2500

export type Scan = {
  key: string
  /** As scanned, which is how it is saved. */
  serial: string
  at: number
  /** Why the server left it out; null while it waits to be saved. */
  problem: string | null
}

/** Newest first. */
export type Scans = Scan[]

export type ScanResult = 'added' | 'twice' | 'full' | 'product' | 'notSerial'

/**
 * What two scans are compared by. The same as `serialKey` in @commerce/core/serials, which the
 * phone cannot load safely (its engine may not know `\p{C}`); test/serials.test.ts compares both.
 */
export function scanKey(raw: string): string {
  return (cleanCode(raw) ?? '').replace(/\s+/g, '').toUpperCase()
}

/** A QR code on the box often holds the maker's web page, never the unit's number. */
const LINK = /^(https?:|www\.)/i

/**
 * Whether this read is a label that is still in view. The camera reports it again and again, also
 * in turns with a second label beside it, so each label's last time in view is kept in `seen`.
 */
export function stillInView(seen: Map<string, number>, raw: string, now: number): boolean {
  const key = scanKey(raw)
  const last = seen.get(key)
  seen.set(key, now)
  return last !== undefined && now - last < REPEAT_MS
}

/** One box scanned. `own` are the product's barcode and SKU, which are on the box as well. */
export function addScan(
  scans: Scans,
  raw: string,
  now: number,
  opts: { limit?: number; own?: readonly (string | null | undefined)[] } = {},
): { scans: Scans; result: ScanResult } {
  const serial = cleanCode(raw)
  const key = scanKey(raw)
  if (!serial || !key || LINK.test(serial)) return { scans, result: 'notSerial' }
  const own = (opts.own ?? []).flatMap((code) => (code ? codeSpellings(code).map(scanKey) : []))
  if (own.includes(key)) return { scans, result: 'product' }
  if (scans.some((s) => s.key === key)) return { scans, result: 'twice' }
  if (scans.length >= Math.min(opts.limit ?? SERIALS_MAX, SERIALS_MAX)) {
    return { scans, result: 'full' }
  }
  return { scans: [{ key, serial, at: now, problem: null }, ...scans], result: 'added' }
}

export const undoScan = (scans: Scans, key: string): Scans => scans.filter((s) => s.key !== key)

/** The serials to send, in the order they were scanned; the ones already refused stay behind. */
export function toSend(scans: Scans): string[] {
  return scans
    .filter((s) => s.problem === null)
    .map((s) => s.serial)
    .reverse()
}

type Saved = {
  added: readonly { serial: string }[]
  refused: readonly { serial: string; reason: string; message: string }[]
}

/**
 * The list after the server answered. Saved serials leave it, and so do those already in stock: a
 * call sent again after a lost answer finds them there. The rest stay with the reason, and what
 * was scanned in the meantime stays too.
 */
export function afterSave(scans: Scans, answer: Saved): Scans {
  const gone = new Set(answer.added.map((a) => scanKey(a.serial)))
  const why = new Map<string, string>()
  for (const r of answer.refused) {
    if (r.reason === 'in_stock') gone.add(scanKey(r.serial))
    else why.set(scanKey(r.serial), r.message)
  }
  return scans
    .filter((s) => !gone.has(s.key))
    .map((s) => ({ ...s, problem: why.get(s.key) ?? s.problem }))
}

/** Units of a purchase order line still to come in. */
export function outstanding(line: {
  quantity: number
  received: number
  rejected: number
}): number {
  return Math.max(0, line.quantity - line.received - line.rejected)
}

/**
 * After a receipt with a lost answer: did it go in? Receiving twice would count the stock twice,
 * so the order is read again and compared with its count just before sending.
 */
export function receiptLanded(
  before: number,
  now: number,
  accepted: number,
): 'done' | 'notSaved' | 'changed' {
  const came = now - before
  return came <= 0 ? 'notSaved' : came >= accepted ? 'done' : 'changed'
}

/** Scans not saved yet, by purchase order line (`po:<line>`) or variant (`shelf:<variant>`). */
export const keptScans = kept<Scans>([])
export const lineScans = (lineId: string) => `po:${lineId}`
export const shelfScans = (variantId: string) => `shelf:${variantId}`
