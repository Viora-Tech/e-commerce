/** SOURCE OF TRUTH: the steps of "Scan a new code" in the app
 * WHAT:  A code no product has: is it the product's barcode or one piece's serial, which product,
 *        is it new stock, then what is sent. Which step follows which is decided here, and so is
 *        when a save keeps its request id.
 * WHY:   A lost answer must never add stock twice: the same answer sent again carries the same
 *        request id, and the server then changes nothing. Pure: no React, no network.
 * WHERE: hooks/use-new-code.ts, hooks/use-new-round.ts, components/new-code-steps.tsx.
 */
import type { Permission } from '@commerce/core/permissions'
import type { newCodeCopy } from '@/data/new-code'
import { fill } from './fill'
import { count } from './format'
import { kept } from './kept'
import { variantLabel } from './product-words'
import { codeSpellings } from './scan-code'
import { type Scans, scanKey } from './serial-scan'

/** One variant a code can be saved on; `onHand` is the count staff see. */
export type NewCodeItem = {
  variantId: string
  productId: string
  productTitle: string
  variantTitle: string
  sku: string | null
  barcode: string | null
  trackSerials: boolean
  trackInventory: boolean
  madeFromOthers: boolean
  onHand: number
  imageUrl: string | null
}

/** Only what the steps need, from a search row or a looked-up code. */
export const toItem = (row: NewCodeItem): NewCodeItem => ({
  variantId: row.variantId,
  productId: row.productId,
  productTitle: row.productTitle,
  variantTitle: row.variantTitle,
  sku: row.sku,
  barcode: row.barcode || null,
  trackSerials: row.trackSerials,
  trackInventory: row.trackInventory,
  madeFromOthers: row.madeFromOthers,
  onHand: row.onHand,
  imageUrl: row.imageUrl,
})

export type NewCodeKind = 'barcode' | 'serial'

export type NewCodeStep =
  | 'kind'
  /** A shop barcode was scanned for a serial: the serial's own label is asked for. */
  | 'label'
  | 'product'
  | 'make'
  | 'replace'
  | 'turnOn'
  | 'stock'
  | 'saved'
  | 'round'
  /** A serial that belongs to a piece already. */
  | 'taken'
  | 'added'
  | 'sent'

export type NewCode = {
  code: string
  /** An EAN or UPC, so most likely the product's barcode. */
  shop: boolean
  kind: NewCodeKind | null
  step: NewCodeStep
  /** The steps "Back" returns to, the last one first out. */
  trail: NewCodeStep[]
  item: NewCodeItem | null
  /** "Is it new stock?"; null until it is answered. */
  newStock: boolean | null
  units: number
}

/** The most units one save may add (saveScannedCode in packages/api). */
export const UNITS_MAX = 9999

export const startCode = (code: string, shop: boolean): NewCode => ({
  code,
  shop,
  kind: null,
  step: 'kind',
  trail: [],
  item: null,
  newStock: null,
  units: 1,
})

/** On to the next step; "Back" returns to this one. */
export const goTo = (now: NewCode, step: NewCodeStep): NewCode => ({
  ...now,
  step,
  trail: [...now.trail, now.step],
})

/** On to a step with nothing to go back to. */
export const settleAt = (now: NewCode, step: NewCodeStep): NewCode => ({ ...now, step, trail: [] })

export const goBack = (now: NewCode): NewCode => ({
  ...now,
  step: now.trail.at(-1) ?? 'kind',
  trail: now.trail.slice(0, -1),
})

/** A shop barcode is on every box, so for "Only on this piece" the serial's label comes first. */
export const pickKind = (now: NewCode, kind: NewCodeKind): NewCode => ({
  ...goTo(now, kind === 'serial' && now.shop ? 'label' : 'product'),
  kind,
})

/** The serial's own label was read: it takes the place of the shop barcode. */
export const pickSerial = (now: NewCode, serial: string): NewCode => ({
  ...goTo(now, 'product'),
  code: serial,
  shop: false,
})

export type CodeRights = {
  /** Save a barcode, add a product, turn serial numbers on. */
  products: boolean
  /** Add units and save serials. */
  stock: boolean
}

/** What this member may save here. Choosing a product needs reading products in both cases. */
export function codeRights(can: (permission: Permission) => boolean): CodeRights {
  const reads = can('products.read')
  return {
    products: reads && can('products.write'),
    stock: reads && can('inventory.read') && can('inventory.write'),
  }
}

/** "Scan more of this product": a new round, so the stock question comes again, unanswered. */
export const nextRound = (now: NewCode): NewCode => ({
  ...settleAt(now, 'stock'),
  code: '',
  newStock: null,
})

/** Units can be added to this variant's own count. */
export const countsOwn = (item: NewCodeItem): boolean => item.trackInventory && !item.madeFromOthers

/** The save raises the stock count. */
export const addsStock = (now: NewCode): boolean =>
  !!now.item && countsOwn(now.item) && now.newStock === true

/** What comes after the product is known. "Is it new stock?" is asked once a round. */
export function stepFor(now: NewCode, item: NewCodeItem): NewCodeStep {
  if (now.kind === 'barcode') {
    const other = item.barcode && !codeSpellings(now.code).includes(item.barcode)
    return other ? 'replace' : 'stock'
  }
  if (item.madeFromOthers) return 'stock'
  if (!item.trackSerials) return 'turnOn'
  return now.newStock !== null && countsOwn(item) ? 'round' : 'stock'
}

export function pickItem(now: NewCode, item: NewCodeItem): NewCode {
  const step = stepFor(now, item)
  const next = { ...now, item }
  return step === 'round' ? settleAt(next, step) : goTo(next, step)
}

/** A product made here is not made again: "Back" goes to the search, not to the form. */
export function madeItem(now: NewCode, item: NewCodeItem): NewCode {
  const next = pickItem(now, item)
  return { ...next, trail: next.trail.filter((s) => s !== 'make') }
}

/** Serial numbers are on now; "Back" goes past the question. */
export function turnedOn(now: NewCode): NewCode {
  if (!now.item) return now
  const item = { ...now.item, trackSerials: true }
  const next = { ...now, item }
  const step = stepFor(next, item)
  return step === 'round' ? settleAt(next, step) : { ...next, step }
}

/** Someone else changed the barcode meanwhile: ask again, or go on when it has none now. */
export function barcodeChanged(now: NewCode, barcode: string | null): NewCode {
  if (!now.item) return now
  const item = { ...now.item, barcode }
  const next = { ...now, item, trail: now.trail.filter((s) => s !== 'replace') }
  return { ...next, step: stepFor(next, item) }
}

export type SaveCodeInput = {
  variantId: string
  code: string
  expectedBarcode: string | null
  add?: { locationId: string; units: number }
}

export function saveCodeInput(now: NewCode, locationId: string): SaveCodeInput | null {
  if (!now.item) return null
  const base = {
    variantId: now.item.variantId,
    code: now.code,
    expectedBarcode: now.item.barcode,
  }
  return addsStock(now) ? { ...base, add: { locationId, units: now.units } } : base
}

/** The stock question is answered well enough to go on. */
export function stockAnswered(now: NewCode): boolean {
  if (!now.item) return false
  if (!countsOwn(now.item)) return true
  if (now.newStock === null) return false
  if (!now.newStock || now.kind === 'serial') return true
  return now.units >= 1 && now.units <= UNITS_MAX
}

export type Sent = { id: string; key: string }

/**
 * The request id of a save. What is sent again unchanged keeps its id, so the server knows it; any
 * other answer or list is another save and gets its own.
 */
export function requestFor(last: Sent | null, input: object, make: () => string): Sent {
  const key = JSON.stringify(input)
  return last?.key === key ? last : { id: make(), key }
}

/** What the server says beside a refusal: which barcode it has now, who has the code. */
export function refusalOf(err: unknown): {
  code: string | null
  barcode: string | null
  variantName: string | null
} {
  const data = (err as { data?: Record<string, unknown> } | null)?.data
  const text = (value: unknown) => (typeof value === 'string' ? value : null)
  return {
    code: text(data?.code),
    barcode: text(data?.barcode),
    variantName: text(data?.variantName),
  }
}

/** 8, 12, 13 or 14 digits that end in the right check digit: a typed EAN or UPC. */
export function hasShopDigits(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false
  const digits = [...code].map(Number)
  const check = digits.pop() ?? 0
  const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

export type Refused = { serial: string; message: string }

/** What a round came to: how many serials are saved, and which were left out with why. */
export function roundResult(answer: { added: readonly unknown[]; refused: readonly Refused[] }): {
  saved: number
  refused: Refused[]
} {
  return {
    saved: answer.added.length,
    refused: answer.refused.map(({ serial, message }) => ({ serial, message })),
  }
}

/** The scans that were sent leave the list; what came in meanwhile stays. */
export function withoutSent(scans: Scans, sent: readonly string[]): Scans {
  const gone = new Set(sent.map(scanKey))
  return scans.filter((s) => !gone.has(s.key))
}

type Words = typeof newCodeCopy

/** "Barcode 8901234500170" under a step's title; nothing in a round without a first code. */
export const codeLine = (now: NewCode, copy: Words): string | undefined =>
  now.code
    ? fill(now.kind === 'serial' ? copy.serial : copy.barcode, { code: now.code })
    : undefined

/** The variant is never cut off by a long name: it stands on its own line. */
export const withVariant = (item: NewCodeItem, words: string): string =>
  [variantLabel(item.variantTitle), words].filter(Boolean).join(' · ')

/** "Black · 12 in stock", "24 in stock", "Black · Out of stock". */
export function itemStock(item: NewCodeItem, copy: Words): string {
  if (item.madeFromOthers) return withVariant(item, copy.fromOthers)
  if (!item.trackInventory) return withVariant(item, copy.notCounted)
  return withVariant(
    item,
    item.onHand > 0 ? fill(copy.inStock, { n: count(item.onHand) }) : copy.outOfStock,
  )
}

/** The scanner's own two lines while a round of serials is open; null keeps "Scan a barcode". */
export function scannerWords(
  now: NewCode,
  { round }: Words,
): { eyebrow: string; title: string } | null {
  const inRound = now.step === 'round' || now.step === 'added' || now.step === 'taken'
  if (!inRound || !now.item) return null
  return { eyebrow: addsStock(now) ? round.eyebrow : round.eyebrowCounted, title: round.title }
}

const RECENT_MAX = 8

/** Newest first, each variant once, with its latest count. */
export function noteItem(list: NewCodeItem[], item: NewCodeItem): NewCodeItem[] {
  return [item, ...list.filter((i) => i.variantId !== item.variantId)].slice(0, RECENT_MAX)
}

/** Products met since the scanner was opened, under the one key `RECENT`. */
export const recentItems = kept<NewCodeItem[]>([])
export const RECENT = 'scanner'
/** Where the open round keeps its scans (`keptScans`); they stay when the product is changed. */
export const ROUND = 'new-code'
