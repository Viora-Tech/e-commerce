/** SOURCE OF TRUTH: Cart drawer rewards tests. WHAT each tier maps to a valid automatic discount, the bar's reached/remaining/fill, "reached" agrees with the evaluator on many carts, the preview prices with the real Combinations, sections normalise, upsells are chosen. WHY the bar must never promise what checkout will not give (the Waimers mismatch). No database. */
import type { DrawerLine, DrawerUpsell } from '@commerce/blocks/cart-upsell'
import { describe, expect, it } from 'vitest'
import { type DiscountCartLine, evaluateDiscount } from '../discounts/evaluate'
import { DiscountInputSchema } from '../discounts/schemas'
import { chooseUpsells, drawerAddons, previewDrawerData } from './drawer-data'
import { rewardProgress, tierDiscountInput, tierRule, upsellDiscountInput } from './rewards'
import {
  type CartDrawerConfig,
  type CartRewardTier,
  defaultCartDrawerConfig,
  normaliseSections,
} from './schemas'

const GIFT = '00000000-0000-4000-8000-0000000000a1'
const GIFT_V = '00000000-0000-4000-8000-0000000000a2'
const MOUSE = '00000000-0000-4000-8000-0000000000b1'
const PAD = '00000000-0000-4000-8000-0000000000c1'

const tier = (
  id: string,
  goal: number,
  reward: CartRewardTier['reward'],
  label = id,
): CartRewardTier => ({
  id,
  goal,
  reward,
  label,
  beforeText: 'Add {remaining} more for {reward}',
  afterText: 'You unlocked {reward}',
  discountId: null,
})

const ship = tier('ship0001', 99_900, { kind: 'free_shipping' }, 'Free shipping')
const ten = tier('tenp0001', 199_800, { kind: 'percent', value: 1000 }, '10% off')
const gift = tier(
  'gift0001',
  299_700,
  { kind: 'gift', productId: GIFT, variantId: GIFT_V, title: 'Pad' },
  'Free pad',
)

const withTiers = (
  tiers: CartRewardTier[],
  goal: 'amount' | 'quantity' = 'amount',
): CartDrawerConfig => {
  const c = defaultCartDrawerConfig()
  return { ...c, rewards: { ...c.rewards, goal, tiers } }
}

const configTierRules = (c: CartDrawerConfig) =>
  new Map(c.rewards.tiers.map((t) => [t.id, tierRule(t, c.rewards.goal)]))

const line = (productId: string, unitPricePaise: number, quantity = 1): DiscountCartLine => ({
  productId,
  quantity,
  unitPricePaise,
})

const drawerLine = (productId: string, unitPricePaise: number, quantity = 1): DrawerLine => ({
  id: `l-${productId}`,
  variantId: `v-${productId}`,
  productId,
  handle: 'h',
  title: 't',
  variantTitle: null,
  imageUrl: null,
  quantity,
  unitPricePaise,
  linePaise: unitPricePaise * quantity,
  compareAtPaise: null,
  available: 10,
  variants: [],
})

describe('tierDiscountInput', () => {
  it('maps every reward kind to a valid automatic discount', () => {
    for (const t of [ship, ten, gift, tier('fix00001', 50_000, { kind: 'fixed', paise: 20_000 })]) {
      for (const goal of ['amount', 'quantity'] as const) {
        const input = tierDiscountInput(goal === 'quantity' ? { ...t, goal: 3 } : t, goal)
        expect(DiscountInputSchema.safeParse(input).success).toBe(true)
        expect(input.kind).toBe('automatic')
        expect(goal === 'amount' ? input.minSubtotalPaise : input.minQuantity).toBe(
          goal === 'amount' ? t.goal : 3,
        )
      }
    }
    expect(tierDiscountInput(ship, 'amount')).toMatchObject({
      type: 'shipping',
      method: 'free_shipping',
    })
    expect(tierDiscountInput(ten, 'amount')).toMatchObject({
      type: 'order',
      method: 'percent',
      value: 1000,
    })
    expect(tierDiscountInput(gift, 'amount')).toMatchObject({ type: 'gift', appliesToIds: [GIFT] })
  })
})

describe('rewardProgress', () => {
  const config = withTiers([ten, ship])
  const rules = configTierRules(config)

  it('sorts tiers by goal and says what the next one needs', () => {
    const p = rewardProgress([line(MOUSE, 50_000)], config.rewards, rules, null)
    expect(p.tiers.map((t) => t.id)).toEqual(['ship0001', 'tenp0001'])
    expect(p.next?.id).toBe('ship0001')
    expect(p.next?.remaining).toBe(49_900)
    expect(p.fillPercent).toBeCloseTo((50_000 / 99_900) * 50, 5)
  })

  it('fills between the reached milestone and the next', () => {
    const p = rewardProgress([line(MOUSE, 149_850)], config.rewards, rules, null)
    expect(p.tiers[0]?.reached).toBe(true)
    expect(p.next?.id).toBe('tenp0001')
    expect(p.fillPercent).toBeCloseTo(75, 5)
  })

  it('is done once every tier is reached', () => {
    const p = rewardProgress([line(MOUSE, 250_000)], config.rewards, rules, null)
    expect(p.done).toBe(true)
    expect(p.fillPercent).toBe(100)
    expect(p.next).toBeNull()
  })

  it('counts items for a quantity goal', () => {
    const q = withTiers([tier('qty00001', 3, { kind: 'percent', value: 500 })], 'quantity')
    const r = configTierRules(q)
    expect(rewardProgress([line(MOUSE, 100, 2)], q.rewards, r, null).next?.remaining).toBe(1)
    expect(rewardProgress([line(MOUSE, 100, 3)], q.rewards, r, null).done).toBe(true)
  })

  it('marks a reached tier not applied when another offer won', () => {
    const p = rewardProgress([line(MOUSE, 250_000)], config.rewards, rules, new Set())
    expect(p.tiers.every((t) => t.reached && !t.applied)).toBe(true)
  })

  it('keeps a reached gift unapplied until the gift is in the cart', () => {
    const g = withTiers([gift])
    const r = configTierRules(g)
    const without = rewardProgress([line(MOUSE, 300_000)], g.rewards, r, null)
    expect(without.tiers[0]).toMatchObject({ reached: true, applied: false, giftInCart: false })
    const withGift = rewardProgress([line(MOUSE, 300_000), line(GIFT, 30_000)], g.rewards, r, null)
    expect(withGift.tiers[0]).toMatchObject({ reached: true, applied: true, giftInCart: true })
  })

  it('agrees with the evaluator on whether each goal is met, cart after cart', () => {
    const all = withTiers([ship, ten, gift])
    for (let paise = 0; paise <= 400_000; paise += 3_331) {
      for (const giftIn of [false, true]) {
        const lines = [line(MOUSE, paise), ...(giftIn ? [line(GIFT, 30_000)] : [])]
        const p = rewardProgress(lines, all.rewards, configTierRules(all), null)
        for (const t of p.tiers) {
          const source = all.rewards.tiers.find((x) => x.id === t.id) as CartRewardTier
          const ok = evaluateDiscount({ lines }, tierRule(source, 'amount')).ok
          // A gift outside the cart is reached but cannot apply yet; everything else matches.
          if (t.reward.kind === 'gift' && !giftIn) expect(ok).toBe(false)
          else expect(ok).toBe(t.reached)
        }
      }
    }
  })
})

describe('previewDrawerData', () => {
  it('prices the preview with the real Combinations: free shipping and 10% stack', () => {
    const config = withTiers([ship, ten])
    const data = previewDrawerData(config, [drawerLine(MOUSE, 250_000)], [])
    expect(data.discountPaise).toBe(25_000)
    expect(data.freeShipping).toBe(true)
    expect(data.totalPaise).toBe(225_000)
    expect(data.rewards?.done).toBe(true)
  })

  it('shows nothing off below the first goal', () => {
    const data = previewDrawerData(withTiers([ship, ten]), [drawerLine(MOUSE, 50_000)], [])
    expect(data.discountPaise).toBe(0)
    expect(data.discounts).toEqual([])
  })
})

describe('upsell discount and choice', () => {
  it('only exists for picked products with a discount', () => {
    const c = defaultCartDrawerConfig().upsells
    expect(upsellDiscountInput({ ...c, discount: { method: 'percent', value: 1000 } })).toBeNull()
    const input = upsellDiscountInput({
      ...c,
      mode: 'manual',
      productIds: [PAD],
      discount: { method: 'percent', value: 1000 },
    })
    expect(input?.bxgy?.buys.appliesTo).toBe('all')
    expect(DiscountInputSchema.safeParse(input).success).toBe(true)
  })

  it('hides what is in the cart, skips sold out products and keeps the limit', () => {
    const card = (id: string, available = true): DrawerUpsell => ({
      productId: id,
      handle: id,
      title: id,
      imageUrl: null,
      compareAtPaise: null,
      variants: [{ id: `v${id}`, title: 'Default', pricePaise: 100, available }],
    })
    const out = chooseUpsells(
      [card('a'), card('b', false), card('a'), card('c'), card('d')],
      new Set(['c']),
      {
        hideInCart: true,
        limit: 2,
      },
    )
    expect(out.map((u) => u.productId)).toEqual(['a', 'd'])
  })
})

describe('drawerAddons', () => {
  const addonOf = (over: Partial<DrawerUpsell['variants'][number]>, inCart = false) => {
    const config = defaultCartDrawerConfig()
    config.addons = [
      {
        id: 'a',
        kind: 'gift_wrap',
        title: 'Wrap',
        description: '',
        productId: 'w',
        variantId: 'vw',
      },
    ]
    const card: DrawerUpsell = {
      productId: 'w',
      handle: 'w',
      title: 'Wrap',
      imageUrl: null,
      compareAtPaise: null,
      variants: [{ id: 'vw', title: 'Default', pricePaise: 100, available: true, ...over }],
    }
    const held = { id: 'line', variantId: 'vw' } as DrawerLine
    return drawerAddons(config, [card], inCart ? [held] : [])
  }

  it('offers an extra only from stock, but keeps one the cart holds', () => {
    expect(addonOf({})).toMatchObject([{ available: true, lineId: null }])
    expect(addonOf({ available: false })).toEqual([])
    expect(addonOf({ preorder: { shipDate: null, note: null } })).toEqual([])
    expect(addonOf({ available: false }, true)).toMatchObject([{ lineId: 'line' }])
  })
})

describe('normaliseSections', () => {
  it('keeps each key once, in its group, with always-on sections on', () => {
    const s = normaliseSections([
      { key: 'checkout', enabled: false },
      { key: 'rewards', enabled: false },
      { key: 'announcement', enabled: true },
      { key: 'rewards', enabled: true },
    ])
    expect(s.filter((x) => x.key === 'rewards')).toEqual([{ key: 'rewards', enabled: false }])
    expect(s.find((x) => x.key === 'checkout')?.enabled).toBe(true)
    expect(s.map((x) => x.key).slice(0, 3)).toEqual(['settings', 'rewards', 'announcement'])
    expect(new Set(s.map((x) => x.key)).size).toBe(s.length)
  })
})
