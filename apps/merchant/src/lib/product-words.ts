import type { productsCopy } from '@/data/products'
import { fill } from './fill'
import { money } from './format'
import type { Tone } from './order-status'

type Copy = typeof productsCopy

/** "Default" is the server's name for the only variant of a product without options. */
const DEFAULT_TITLE = /^(default( title)?)?$/i

/** "Black / L", or null for a product without options. */
export function variantLabel(title: string): string | null {
  return DEFAULT_TITLE.test(title.trim()) ? null : title
}

/** "Claw Aquila · Black", or only the product's name when it has no options. */
export function itemName(product: string, variant: string): string {
  const own = variantLabel(variant)
  return own ? `${product} · ${own}` : product
}

/** "₹4,499", "₹499 to ₹999", or "No price yet". */
export function priceRange(min: number | null, max: number | null, copy: Copy): string {
  if (min === null) return copy.noPrice
  return max === null || max === min
    ? money(min)
    : fill(copy.priceRange, { min: money(min), max: money(max) })
}

/** The stock chip: out, oversold (pre-orders owed), few left, or the count. */
export function stockWords(
  available: number,
  low: number,
  copy: Copy,
): { tone: Tone; label: string } {
  if (available < 0) return { tone: 'bad', label: fill(copy.oversold, { n: -available }) }
  if (available === 0) return { tone: 'bad', label: copy.outOfStock }
  return available <= low
    ? { tone: 'warn', label: fill(copy.left, { n: available }) }
    : { tone: 'ok', label: fill(copy.inStock, { n: available }) }
}

/** Whole percent off the compare-at price; null when there is nothing to shout about. */
export function percentOff(price: number | null, mrp: number | null): number | null {
  if (price === null || mrp === null || mrp <= price) return null
  return Math.round(((mrp - price) / mrp) * 100) || null
}

/** "Hub ×1, Short cable ×2": what a variant made from other items uses. */
export function madeFromText(parts: { label: string; quantity: number }[], copy: Copy): string {
  return parts.map((p) => `${p.label || copy.stock.deletedItem} ×${p.quantity}`).join(', ')
}
