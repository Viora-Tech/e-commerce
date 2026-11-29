/** SOURCE OF TRUTH: variant picking on product rules — WHAT: a `products` rule with
 * `target.variants` matches only the picked variants, unpicked ones fall to the next rule
 * (General), picked variants beat product beats collection beats every product, the rule price
 * follows the line's variant, and rules saved before still parse and match as before / WHY:
 * owner, 30 Nov 2026: Skates packs of 80 and 160 ship free under General, packs of 20 and 40
 * keep the Skates rule's ₹99. */
import { describe, expect, it } from 'vitest'
import { item, rule } from '../../testing/delivery-options-fixtures'
import { RouteRuleInputSchema, ruleSpecificity } from './config'
import { cartRulePrices } from './rule-price'
import { ruleGroups } from './rule-split'
import { matchRules, ruleMatchesItem } from './rules'

const line = (productId: string, variantId: string, collectionIds: string[] = []) => ({
  ...item(productId, collectionIds),
  variantId,
})

const SKATES = rule(
  'skates',
  {
    name: 'Skates',
    target: {
      kind: 'products',
      values: ['skates', 'mouse'],
      variants: { skates: ['speed-20', 'speed-40'] },
    },
    routes: [{ carrier: 'delhivery' }],
    price: { mode: 'fixed', fixedPaise: 9_900 },
  },
  0,
)
const GENERAL = rule(
  'general',
  {
    name: 'General',
    target: { kind: 'all', values: [] },
    routes: [{ carrier: 'delhivery', speed: 'standard' }],
    price: { mode: 'free' },
  },
  1,
)
const SKATES_PRODUCT = rule(
  'skates-product',
  {
    name: 'Skates product',
    target: { kind: 'products', values: ['skates'] },
    routes: [{ carrier: 'delhivery' }],
  },
  2,
)
const SKATES_COLLECTION = rule(
  'skates-col',
  {
    name: 'Skates collection',
    target: { kind: 'collections', values: ['col-skates'] },
    routes: [{ carrier: 'delhivery' }],
  },
  3,
)

describe('variant picking on product rules', () => {
  it('matches only the picked variants', () => {
    expect(ruleMatchesItem(SKATES, line('skates', 'speed-20'))).toBe(true)
    expect(ruleMatchesItem(SKATES, line('skates', 'speed-40'))).toBe(true)
    expect(ruleMatchesItem(SKATES, line('skates', 'speed-80'))).toBe(false)
    expect(ruleMatchesItem(SKATES, line('skates', 'trial-160'))).toBe(false)
    // Facts read per product (no variant) do not match a rule that picked some variants.
    expect(ruleMatchesItem(SKATES, item('skates'))).toBe(false)
    // Another product in the same rule, with no variant list, holds every variant.
    expect(ruleMatchesItem(SKATES, line('mouse', 'mouse-black'))).toBe(true)
    expect(ruleMatchesItem(SKATES, item('mouse'))).toBe(true)
  })

  it('sends unpicked variants of the same product to the General rule', () => {
    const rules = [SKATES, GENERAL]
    expect(matchRules(rules, 'std', [line('skates', 'speed-20')]).winners).toEqual([SKATES])
    expect(matchRules(rules, 'std', [line('skates', 'speed-80')]).winners).toEqual([GENERAL])
    expect(cartRulePrices(rules, 'std', [line('skates', 'speed-160')])).toEqual([GENERAL.price])
    expect(cartRulePrices(rules, 'std', [line('skates', 'speed-20')])).toEqual([SKATES.price])
  })

  it('ranks picked variants over product over collection over every product', () => {
    const rules = [GENERAL, SKATES_COLLECTION, SKATES_PRODUCT, SKATES]
    const picked = line('skates', 'speed-20', ['col-skates'])
    const unpicked = line('skates', 'speed-80', ['col-skates'])
    expect(matchRules(rules, 'std', [picked]).winners).toEqual([SKATES])
    expect(matchRules(rules, 'std', [unpicked]).winners).toEqual([SKATES_PRODUCT])
    expect(matchRules([GENERAL, SKATES_COLLECTION], 'std', [unpicked]).winners).toEqual([
      SKATES_COLLECTION,
    ])
    expect(ruleSpecificity(SKATES)).toBeGreaterThan(ruleSpecificity(SKATES_PRODUCT))
    expect(ruleSpecificity(SKATES_PRODUCT)).toBeGreaterThan(ruleSpecificity(SKATES_COLLECTION))
    expect(ruleSpecificity(SKATES_COLLECTION)).toBeGreaterThan(ruleSpecificity(GENERAL))
    // Per line: the mouse in the Skates rule is a plain product match.
    expect(ruleSpecificity(SKATES, 'mouse')).toBe(ruleSpecificity(SKATES_PRODUCT))
    expect(ruleSpecificity(SKATES, 'skates')).toBe(4)
  })

  it('a mixed cart has both prices, and a split keeps the two variants apart', () => {
    const rules = [SKATES, GENERAL]
    const cart = [line('skates', 'speed-20'), line('skates', 'speed-80')]
    expect(cartRulePrices(rules, 'std', cart)).toEqual([SKATES.price, GENERAL.price])
    expect(matchRules(rules, 'std', cart).winners).toEqual([SKATES, GENERAL])
    // Courier in common (Delhivery Standard): one parcel, no split.
    expect(
      ruleGroups(
        {
          options: [],
          rules,
          routeSettings: [],
          version: 'v1',
        },
        cart,
        [],
        400,
      ),
    ).toBeNull()
  })

  it('parses rules saved before variant picking, and matches them as before', () => {
    const old = RouteRuleInputSchema.parse({
      name: 'Skates',
      target: { kind: 'products', values: ['skates'] },
      routes: [{ carrier: 'delhivery' }],
      price: { mode: 'fixed', fixedPaise: 9_900, freeAbovePaise: 45_000 },
    })
    expect(old.target.variants).toBeUndefined()
    const saved = rule('old', old, 0)
    expect(ruleMatchesItem(saved, item('skates'))).toBe(true)
    expect(ruleMatchesItem(saved, line('skates', 'speed-80'))).toBe(true)
    expect(ruleSpecificity(saved)).toBe(3)
  })

  it('rejects an empty variant list for a product', () => {
    expect(
      RouteRuleInputSchema.safeParse({
        name: 'Empty',
        target: { kind: 'products', values: ['skates'], variants: { skates: [] } },
        routes: [{ carrier: 'delhivery' }],
      }).success,
    ).toBe(false)
  })
})
