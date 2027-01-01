/** SOURCE OF TRUTH: the deal editor's form — WHAT: a deal as typed (strings), its blank start, what is wrong with it, and how it becomes the API's input and the preview's cards / WHY: pure, so the editor, its cards and the tests share one reading of the fields; the server checks the same shape again (`DealInputSchema`) */
import type { QuantityBreakDeal } from '@commerce/blocks/quantity-breaks'
import type { DealInput, DealTier } from '@commerce/core/quantity-breaks'
import type { quantityBreaksContent } from '@/data/quantity-breaks'
import type { api } from '@/lib/api-client'
import { fromLocalInput, toLocalInput } from '../../discounts/form-state'
import {
  type AddonForm,
  addonFormOf,
  addonInput,
  blankAddon,
  blankGift,
  type GiftForm,
  giftFormOf,
  giftInput,
} from './extras-form'

export type LoadedDeal = Awaited<ReturnType<typeof api.quantityBreaks.get>>['deal']

export type TierMethod = 'none' | DealTier['method']

export type TierForm = {
  /** Kept while the row is moved or its quantity typed. */
  id: string
  quantity: string
  name: string
  method: TierMethod
  /** Percent, or rupees. */
  value: string
  label: string
  badge: string
}

export type DealForm = {
  name: string
  title: string
  appliesTo: DealInput['appliesTo']
  productIds: string[]
  collectionIds: string[]
  together: boolean
  tiers: TierForm[]
  /** The row shown first. */
  defaultId: string
  startsAt: string
  endsAt: string
  status: DealInput['status']
  /** Phase 2: the Gift and Add-on tabs, off by default. */
  gift: GiftForm
  addon: AddonForm
}

type ErrorKey =
  | 'name'
  | 'title'
  | 'items'
  | 'tiers'
  | 'endsAt'
  | `quantity:${string}`
  | `value:${string}`
export type DealErrors = Partial<Record<ErrorKey, string>>

type ErrorCopy = (typeof quantityBreaksContent)['errors']

let made = 0
const tierId = () => `tier-${++made}`

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN)
const amount = (text: string) => (text.trim() ? Math.round(Number(text) * 100) : Number.NaN)

const blankTier = (quantity: string, patch: Partial<TierForm> = {}): TierForm => ({
  id: tierId(),
  quantity,
  name: '',
  method: 'percent',
  value: '',
  label: '',
  badge: '',
  ...patch,
})

/** The design's start: 1 at the usual price, 2 at 10% off (picked first), 3 at 15% off. */
export function blankDeal(): DealForm {
  const two = blankTier('2', { value: '10', badge: 'Most popular' })
  return {
    name: '',
    title: '',
    appliesTo: 'products',
    productIds: [],
    collectionIds: [],
    together: false,
    tiers: [
      blankTier('1', { method: 'none', label: 'Standard price' }),
      two,
      blankTier('3', { value: '15' }),
    ],
    defaultId: two.id,
    startsAt: '',
    endsAt: '',
    status: 'active',
    gift: blankGift(),
    addon: blankAddon(),
  }
}

export function formOf(d: LoadedDeal): DealForm {
  const tiers = d.tiers.map((t) => ({
    id: tierId(),
    quantity: String(t.quantity),
    name: t.name,
    method: t.value === 0 ? ('none' as const) : t.method,
    value: t.value === 0 ? '' : String(t.value / 100),
    label: t.label,
    badge: t.badge,
  }))
  const picked = tiers.find((t) => t.quantity === String(d.defaultQuantity)) ?? tiers[0]
  return {
    name: d.name,
    title: d.title,
    appliesTo: d.appliesTo,
    productIds: d.appliesTo === 'products' ? d.appliesToIds : [],
    collectionIds: d.appliesTo === 'collections' ? d.appliesToIds : [],
    together: d.together,
    tiers,
    defaultId: picked?.id ?? '',
    startsAt: toLocalInput(d.startsAt),
    endsAt: toLocalInput(d.endsAt),
    status: d.state === 'paused' ? 'disabled' : 'active',
    gift: giftFormOf(d.gift, tiers),
    addon: addonFormOf(d.addon, tiers),
  }
}

/** One more tier: the next number up, with a blank price drop of the last tier's kind. */
export function nextTier(tiers: readonly TierForm[]): TierForm {
  const most = Math.max(0, ...tiers.map((t) => whole(t.quantity) || 0))
  const last = tiers.at(-1)?.method
  return blankTier(String(Math.min(100, most + 1)), {
    method: !last || last === 'none' ? 'percent' : last,
  })
}

export const idsOf = (f: DealForm) =>
  f.appliesTo === 'products' ? f.productIds : f.appliesTo === 'collections' ? f.collectionIds : []

const tierOf = (t: TierForm): DealTier => ({
  quantity: whole(t.quantity),
  method: t.method === 'none' ? 'percent' : t.method,
  value: t.method === 'none' ? 0 : amount(t.value),
  name: t.name.trim(),
  label: t.label.trim(),
  badge: t.badge.trim(),
})

export function toInput(f: DealForm): DealInput {
  return {
    name: f.name.trim(),
    title: f.title.trim(),
    appliesTo: f.appliesTo,
    appliesToIds: idsOf(f),
    together: f.together,
    tiers: f.tiers.map(tierOf),
    defaultQuantity: whole(f.tiers.find((t) => t.id === f.defaultId)?.quantity ?? ''),
    startsAt: fromLocalInput(f.startsAt),
    endsAt: fromLocalInput(f.endsAt),
    status: f.status,
    gift: giftInput(f.gift, f.tiers),
    addon: addonInput(f.addon, f.tiers),
  }
}

const validQuantity = (n: number) => n >= 1 && n <= 100

/** The tiers complete enough to price: the preview and the summary leave the others out. */
export const readyTiers = (f: DealForm): DealTier[] =>
  toInput(f).tiers.filter(
    (t, i, all) =>
      all.findIndex((x) => x.quantity === t.quantity) === i &&
      validQuantity(t.quantity) &&
      t.value >= 0 &&
      (t.method !== 'percent' || t.value <= 10_000),
  )

/** The unsaved deal as the storefront's cards draw it; null until one tier is complete. */
export function previewDeal(f: DealForm): QuantityBreakDeal | null {
  const tiers = readyTiers(f)
  const [first] = tiers
  if (!first) return null
  const chosen = toInput(f).defaultQuantity
  const defaultQuantity = tiers.some((t) => t.quantity === chosen) ? chosen : first.quantity
  return { id: 'preview', title: f.title, tiers, defaultQuantity }
}

export function errorsOf(f: DealForm, copy: ErrorCopy): DealErrors {
  const out: DealErrors = {}
  const input = toInput(f)
  if (!input.name) out.name = copy.name
  if (!input.title) out.title = copy.title
  if (input.appliesTo !== 'all' && input.appliesToIds.length === 0) {
    out.items = copy[input.appliesTo]
  }
  f.tiers.forEach((t, i) => {
    const tier = input.tiers[i] as DealTier
    const before = input.tiers.findIndex((x) => x.quantity === tier.quantity)
    if (!validQuantity(tier.quantity)) out[`quantity:${t.id}`] = copy.quantity
    else if (before !== i) out[`quantity:${t.id}`] = copy.twice(t.quantity)
    if (t.method === 'none') return
    const tooMuch = t.method === 'percent' && tier.value > 10_000
    if (!(tier.value > 0) || tooMuch) {
      out[`value:${t.id}`] = t.method === 'percent' ? copy.percent : copy.amount
    }
  })
  if (f.tiers.every((t) => t.method === 'none')) out.tiers = copy.noDrop
  if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt) out.endsAt = copy.end
  return out
}
