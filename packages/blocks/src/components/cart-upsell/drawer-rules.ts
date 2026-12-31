/** SOURCE OF TRUTH: what the Cart drawer shows — WHAT: the one rule for whether a section draws (`sectionShown`, `shownSections`) and the per-open pick from the empty cart's automatic pool (`pickShownUpsells`) / WHY: the storefront drawer, the side column and the editor's live preview must agree; a section the merchant switched off (the eye-slash in the editor's list) draws nowhere */
import type { CartAddingDetail } from '../../store-actions'
import type { DrawerData, DrawerLine, DrawerLook, DrawerSectionKey } from './cart-upsell-types'

/** Whether a section draws: in the merchant's list and switched on. One rule for every section. */
export const sectionShown = (look: Pick<DrawerLook, 'sections'>, key: DrawerSectionKey): boolean =>
  look.sections.some((s) => s.key === key && s.enabled)

/** The sections that draw, in the merchant's order. */
export const shownSections = (look: Pick<DrawerLook, 'sections'>): DrawerSectionKey[] =>
  look.sections.filter((s) => s.enabled).map((s) => s.key)

/** Drawn under the Checkout button wherever the merchant put them (owner, 12 Dec 2026). */
const UNDER_CHECKOUT: ReadonlySet<DrawerSectionKey> = new Set(['trust', 'paymentIcons'])

/**
 * The footer's order from the merchant's shown sections, with two fixed places (owner, 12 Dec
 * 2026): Trust badges and Payment icons always sit below Checkout, and the Cart summary note
 * ("Don't Sleep On It, Shop Now!") is drawn inside Checkout's part, under the discounts and
 * just above the button (`noteInCheckout`), so it leaves the list. Without Checkout the list
 * stays as the merchant set it.
 */
export function footerSections(shown: readonly DrawerSectionKey[]): {
  keys: DrawerSectionKey[]
  noteInCheckout: boolean
} {
  if (!shown.includes('checkout')) return { keys: [...shown], noteInCheckout: false }
  const keys: DrawerSectionKey[] = []
  for (const k of shown) {
    if (k === 'subtotal' || UNDER_CHECKOUT.has(k)) continue
    keys.push(k)
    if (k === 'checkout') keys.push(...shown.filter((u) => UNDER_CHECKOUT.has(u)))
  }
  return { keys, noteInCheckout: shown.includes('subtotal') }
}

/**
 * The cards for this open: when the server sent a larger automatic pool (`pickCount`), a fresh
 * random `pickCount` of it (Fisher-Yates), so the empty cart's picks change from open to open;
 * otherwise the cards as sent, in the merchant's order.
 */
export function pickShownUpsells(data: DrawerData, random: () => number = Math.random): DrawerData {
  const count = data.pickCount
  if (!count || data.upsells.length <= count) return data
  const pool = [...data.upsells]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const a = pool[i]
    const b = pool[j]
    if (a === undefined || b === undefined) continue
    pool[i] = b
    pool[j] = a
  }
  return { ...data, upsells: pool.slice(0, count), pickCount: undefined }
}

/** The drawer line an add on its way draws (`CartAddingDetail`), until the cart answers. */
export function addingDrawerLine(add: CartAddingDetail): DrawerLine {
  return {
    id: `adding:${add.variantId}`,
    variantId: add.variantId,
    productId: '',
    handle: add.handle ?? '',
    title: add.title,
    variantTitle: add.variantTitle ?? null,
    imageUrl: add.imageUrl ?? null,
    quantity: add.quantity,
    unitPricePaise: add.linePaise != null ? Math.round(add.linePaise / add.quantity) : 0,
    linePaise: add.linePaise ?? 0,
    compareAtPaise: null,
    available: add.quantity,
    variants: [],
    ...(add.linePaise == null ? { priceText: add.priceText ?? '' } : {}),
  }
}

/**
 * The lines the drawer shows while adds are on their way: the ones it already knows, with each
 * add folded into its variant's line (one more of it) or put at the end as a new line.
 */
export function withAddingLines(
  known: readonly DrawerLine[],
  adding: readonly CartAddingDetail[],
): DrawerLine[] {
  const lines = [...known]
  for (const add of adding) {
    const at = lines.findIndex((l) => l.variantId === add.variantId && !l.gift)
    const line = lines[at]
    if (!line) {
      lines.push(addingDrawerLine(add))
      continue
    }
    lines[at] = {
      ...line,
      quantity: line.quantity + add.quantity,
      linePaise: line.linePaise + (add.linePaise ?? line.unitPricePaise * add.quantity),
      available: Math.max(line.available, line.quantity + add.quantity),
    }
  }
  return lines
}

/**
 * Each line's React key: its variant for the first line of that variant, so the line an add
 * drew and the cart's real line for it are one element (no flicker when the answer lands).
 */
export function lineKeys(lines: readonly DrawerLine[]): string[] {
  const seen = new Set<string>()
  return lines.map((l) => {
    if (seen.has(l.variantId)) return l.id
    seen.add(l.variantId)
    return l.variantId
  })
}
