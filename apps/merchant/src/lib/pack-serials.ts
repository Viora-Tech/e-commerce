/** SOURCE OF TRUTH: the serials picked for a parcel before it is booked
 * WHAT:  Which unit goes with which item, how many are left to scan, what the booking sends, and
 *        what the result card of one scan says and offers.
 * WHY:   The server decides what a scan is (`serials.checkPackScan`); the app only keeps the good
 *        ones and never offers a step it would refuse. Pure: no React, no network.
 * WHERE: app/pack/[id].tsx, components/pack-serials-card.tsx, components/ship-form.tsx.
 */
import { kept } from './kept'
import { scanKey } from './serial-scan'
import type { PackingItem, PackScan } from './serial-types'

export type PackPick = { lineId: string; variantId: string; serial: string }

/** Units picked and not booked yet, by order and parcel. */
export const keptPicks = kept<PackPick[]>([])
export const packId = (orderId: string, parcelId: string | null) => `${orderId}:${parcelId ?? ''}`

export function addPick(picks: PackPick[], pick: PackPick): PackPick[] {
  return picks.some((p) => scanKey(p.serial) === scanKey(pick.serial)) ? picks : [...picks, pick]
}

export function dropPick(picks: PackPick[], serial: string): PackPick[] {
  return picks.filter((p) => p.serial !== serial)
}

export const picksOf = (item: PackingItem, picks: readonly PackPick[]) =>
  picks.filter((p) => p.lineId === item.lineId && p.variantId === item.variantId)

/** Units of the parcel that would go out without a serial. */
export function unitsLeft(items: readonly PackingItem[], picks: readonly PackPick[]): number {
  return items.reduce((n, i) => n + Math.max(0, i.toScan - picksOf(i, picks).length), 0)
}

/** As the API takes them: the serials of each order line. Undefined when nothing was scanned. */
export function pickedLines(picks: readonly PackPick[]) {
  if (picks.length === 0) return undefined
  const lines = [...new Set(picks.map((p) => p.lineId))]
  return lines.map((lineId) => ({
    lineId,
    serials: picks.filter((p) => p.lineId === lineId).map((p) => p.serial),
  }))
}

export type PackCard = {
  kind: 'right' | 'twice' | 'enough' | 'wrong' | 'sold' | 'notInStock' | 'unknown'
  tone: 'ok' | 'warn' | 'bad'
  /** The main button. `add` puts an unknown serial on record and then packs it. */
  action: 'pack' | 'another'
  /** The items an unknown serial could be added to; empty when it may not be added. */
  addTo: PackingItem[]
}

const CARD: Record<PackScan['result'], Omit<PackCard, 'addTo'>> = {
  ok: { kind: 'right', tone: 'ok', action: 'pack' },
  scanned: { kind: 'twice', tone: 'warn', action: 'another' },
  enough: { kind: 'enough', tone: 'warn', action: 'another' },
  wrong_product: { kind: 'wrong', tone: 'bad', action: 'another' },
  already_sold: { kind: 'sold', tone: 'bad', action: 'another' },
  not_in_stock: { kind: 'notInStock', tone: 'bad', action: 'another' },
  unknown: { kind: 'unknown', tone: 'warn', action: 'another' },
}

/** The card for one scan. Only someone who may change stock can put an unknown serial on record. */
export function packCard(scan: PackScan, canAdd: boolean): PackCard {
  const card = CARD[scan.result]
  const open = scan.items.filter((i) => i.toScan > i.scanned)
  return { ...card, addTo: card.kind === 'unknown' && canAdd ? open : [] }
}

/** The item a good scan is for, with how many of it are scanned once this one is packed. */
export function scannedItem(scan: PackScan): { item: PackingItem; n: number } | null {
  const item = scan.items.find(
    (i) => i.lineId === scan.lineId && i.variantId === scan.unit?.product.variantId,
  )
  return item ? { item, n: item.scanned + 1 } : null
}
