import type { serialsCopy } from '@/data/serials'
import { fill } from './fill'
import type { PackCard } from './pack-serials'
import { itemName } from './product-words'
import type { PackScan } from './serial-types'

/** What the card says under the product when the scanned unit cannot simply be packed. */
export function packWords(
  scan: PackScan,
  card: PackCard,
  copy: (typeof serialsCopy)['pack'],
): { lead: string; rest: string | null } {
  const { number: n } = scan.order
  const { unit } = scan
  const name = unit ? itemName(unit.product.title, unit.product.variantTitle ?? '') : ''
  const needs =
    scan.needs.length > 0
      ? fill(copy.needs, { n, items: scan.needs.join(', ') })
      : fill(copy.needsNothing, { n })
  switch (card.kind) {
    case 'wrong':
      return { lead: needs, rest: fill(copy.scanned, { name }) }
    case 'twice':
      return { lead: fill(copy.twice, { n }), rest: null }
    case 'enough':
      return { lead: fill(copy.enough, { n, name }), rest: null }
    case 'sold':
      return {
        lead: unit?.order ? fill(copy.sold, { n: unit.order.number }) : copy.soldPlain,
        rest: needs,
      }
    case 'unknown':
      return {
        lead: fill(copy.unknown, { serial: scan.serial }),
        rest: card.addTo.length > 0 ? copy.unknownHelp : copy.unknownAsk,
      }
    default: {
      const why = unit && unit.status !== 'sold' ? copy[unit.status] : copy.in_stock
      return { lead: why, rest: needs }
    }
  }
}
