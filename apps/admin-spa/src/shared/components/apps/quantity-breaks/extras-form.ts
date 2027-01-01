/** SOURCE OF TRUTH: the deal editor's Gift, Add-on and A/B test forms — WHAT: the gift per tier, the add-ons and version B as typed (strings), their blank start, what is wrong with them and how they become the API's input / WHY: pure, so the tabs, the editor and the tests share one reading; the server checks the same shape again (`DealInputSchema`, `StartTestSchema`) */
import type { DealAddon, DealGift, DealInput, VersionBInput } from '@commerce/core/quantity-breaks'
import type { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'

/** One tier's gift, keyed by the tier row's id while the merchant edits. */
export type TierGiftForm = { productId: string; count: string }

export type GiftForm = {
  enabled: boolean
  /** The gift products picked, up to 3; each tier picks one of them or none. */
  productIds: string[]
  byTier: Record<string, TierGiftForm>
  showLocked: boolean
  line: string
  tag: string
}

export type AddonItemForm = {
  productId: string
  method: DealAddon['items'][number]['method']
  /** Rupees, or a percent. */
  value: string
}

export type AddonForm = {
  enabled: boolean
  items: AddonItemForm[]
  /** The tier row the add-ons show from; empty: every tier. */
  fromId: string
  title: string
  line: string
  tag: string
}

/** A tier row as these forms read it. */
type TierRow = { id: string; quantity: string; method: string; value: string }

export const MAX_GIFT_PRODUCTS = 3

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN)
const amount = (text: string) => (text.trim() ? Math.round(Number(text) * 100) : Number.NaN)

export const blankGift = (): GiftForm => ({
  enabled: false,
  productIds: [],
  byTier: {},
  showLocked: true,
  line: '',
  tag: '',
})

export const blankAddon = (): AddonForm => ({
  enabled: false,
  items: [],
  fromId: '',
  title: '',
  line: '',
  tag: '',
})

/** A saved gift on the editor's tier rows. */
export function giftFormOf(gift: DealGift | null, tiers: readonly TierRow[]): GiftForm {
  if (!gift) return blankGift()
  const byTier: Record<string, TierGiftForm> = {}
  for (const g of gift.tiers) {
    const row = tiers.find((t) => whole(t.quantity) === g.quantity)
    if (row) byTier[row.id] = { productId: g.productId, count: String(g.count) }
  }
  const productIds = [...new Set(gift.tiers.map((g) => g.productId))]
  return { ...gift, productIds, byTier }
}

export function addonFormOf(addon: DealAddon | null, tiers: readonly TierRow[]): AddonForm {
  if (!addon) return blankAddon()
  const from = tiers.find((t) => whole(t.quantity) === addon.fromQuantity)
  return {
    ...addon,
    items: addon.items.map((i) => ({
      productId: i.productId,
      method: i.method,
      value: String(i.value / 100),
    })),
    fromId: from?.id ?? '',
  }
}

/** The gift as the API takes it; null when it was never set up (a phase 1 deal stays as it was). */
export function giftInput(g: GiftForm, tiers: readonly TierRow[]): DealInput['gift'] {
  const picked = tiers.flatMap((t) => {
    const own = g.byTier[t.id]
    if (!own?.productId || !g.productIds.includes(own.productId)) return []
    return [{ quantity: whole(t.quantity), productId: own.productId, count: whole(own.count) }]
  })
  if (!g.enabled && picked.length === 0 && g.productIds.length === 0) return null
  return {
    enabled: g.enabled,
    tiers: picked,
    showLocked: g.showLocked,
    line: g.line.trim(),
    tag: g.tag.trim(),
  }
}

export function addonInput(a: AddonForm, tiers: readonly TierRow[]): DealInput['addon'] {
  if (!a.enabled && a.items.length === 0) return null
  const from = tiers.find((t) => t.id === a.fromId)
  return {
    enabled: a.enabled,
    items: a.items.map((i) => ({
      productId: i.productId,
      method: i.method,
      value: amount(i.value),
    })),
    fromQuantity: from ? whole(from.quantity) : null,
    title: a.title.trim(),
    line: a.line.trim(),
    tag: a.tag.trim(),
  }
}

type ErrorCopy = (typeof quantityBreaksExtrasContent)['errors']

export type ExtrasErrors = Partial<
  Record<'gift' | `giftCount:${string}` | `addon:${number}`, string>
>

/** What is wrong with the gift and add-ons, once switched on. */
export function extrasErrors(
  g: GiftForm,
  a: AddonForm,
  tiers: readonly TierRow[],
  copy: ErrorCopy,
): ExtrasErrors {
  const out: ExtrasErrors = {}
  const gift = giftInput(g, tiers)
  if (g.enabled && (gift?.tiers.length ?? 0) === 0) out.gift = copy.giftTier
  for (const t of tiers) {
    const own = g.byTier[t.id]
    if (!own?.productId) continue
    const n = whole(own.count)
    if (!(n >= 1 && n <= 10)) out[`giftCount:${t.id}`] = copy.giftCount
  }
  a.items.forEach((item, i) => {
    const v = amount(item.value)
    const bad =
      !(v >= 0) || (item.method === 'percent' && v > 10_000) || (item.method === 'price' && v < 1)
    if (bad) out[`addon:${i}`] = copy.addonValue
  })
  return out
}

/** Version B as typed: A's tiers to change, or no deal. */
export type VersionBForm = {
  kind: 'deal' | 'none'
  tiers: { quantity: number; method: 'none' | 'percent' | 'fixed' | 'price'; value: string }[]
  gift: boolean
  addon: boolean
  metric: 'revenue' | 'orders'
}

/** B starts as a copy of A. */
export function versionBOf(
  tiers: readonly TierRow[],
  hasGift: boolean,
  hasAddon: boolean,
): VersionBForm {
  return {
    kind: 'deal',
    tiers: tiers
      .map((t) => ({
        quantity: whole(t.quantity),
        method: t.method as VersionBForm['tiers'][number]['method'],
        value: t.value,
      }))
      .filter((t) => t.quantity >= 1),
    gift: hasGift,
    addon: hasAddon,
    metric: 'revenue',
  }
}

export function versionBInput(b: VersionBForm): {
  b: VersionBInput
  metric: VersionBForm['metric']
} {
  if (b.kind === 'none') return { b: { kind: 'none' }, metric: b.metric }
  return {
    b: {
      kind: 'deal',
      tiers: b.tiers.map((t) => ({
        quantity: t.quantity,
        method: t.method === 'none' ? 'percent' : t.method,
        value: t.method === 'none' ? 0 : amount(t.value),
        name: '',
        label: '',
        badge: '',
      })),
      gift: b.gift,
      addon: b.addon,
    },
    metric: b.metric,
  }
}

/** Whether version B is complete enough to start. */
export const versionBReady = (b: VersionBForm): boolean =>
  b.kind === 'none' ||
  (b.tiers.length > 0 &&
    b.tiers.some((t) => t.method !== 'none') &&
    b.tiers.every((t) => t.method === 'none' || amount(t.value) > 0))
