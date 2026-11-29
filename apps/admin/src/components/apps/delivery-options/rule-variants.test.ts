/** Variant picking in the Product rule dialog (owner, 30 Nov 2026): the draft keeps a partly
 * ticked product's variants, saves them only when there are some, the card says "1 product ·
 * 2 variants", and "Sort by most specific" puts a variant rule above a product rule. */
import { type RouteRule, RouteRuleInputSchema } from '@commerce/core/delivery-options'
import { describe, expect, it } from 'vitest'
import { deliveryOptionsContent } from '@/data/delivery-options'
import { ruleTargetLabel } from './format'
import { draftOf, ruleInputOf } from './rule-draft'
import { orderAdvice, orderKind, sortBySpecificity } from './rule-order'
import { pickedTitles } from './rule-pick-tabs'

const saved = (id: string, target: Record<string, unknown>, position = 0): RouteRule => ({
  ...RouteRuleInputSchema.parse({ name: id, target, routes: [{ carrier: 'delhivery' }] }),
  id,
  position,
})

const SKATES = saved('Skates', {
  kind: 'products',
  values: ['skates'],
  variants: { skates: ['v20', 'v40'] },
})
const PRODUCT = saved('Product', { kind: 'products', values: ['skates'] }, 1)

describe('variant picking in the rule dialog', () => {
  it('opens and saves the picked variants', () => {
    const draft = draftOf(SKATES)
    expect(draft.variants).toEqual({ skates: ['v20', 'v40'] })
    expect(ruleInputOf(draft).target).toEqual(SKATES.target)
  })

  it('saves a rule without picked variants exactly as before', () => {
    expect(ruleInputOf(draftOf(PRODUCT)).target).toEqual({ kind: 'products', values: ['skates'] })
    // A product unpicked since keeps no stale variants.
    const draft = { ...draftOf(SKATES), values: ['mouse'] }
    expect(ruleInputOf(draft).target).toEqual({ kind: 'products', values: ['mouse'] })
  })

  it('counts products and variants on the card', () => {
    expect(ruleTargetLabel(SKATES, deliveryOptionsContent)).toBe('1 product · 2 variants')
    expect(ruleTargetLabel(PRODUCT, deliveryOptionsContent)).toBe('1 product')
  })

  it('sorts a variant rule above a product rule', () => {
    expect(sortBySpecificity([PRODUCT, SKATES]).map((r) => r.id)).toEqual(['Skates', 'Product'])
    expect(orderAdvice([PRODUCT, SKATES])).toEqual([{ specific: SKATES, broad: PRODUCT }])
    expect(orderKind(SKATES)).toBe('variants')
    expect(orderKind(PRODUCT)).toBe('products')
  })

  it('names a partly ticked product with its variants', () => {
    const item = {
      id: 'skates',
      title: 'Skates',
      variants: [
        { id: 'v20', title: 'Speed / 20' },
        { id: 'v80', title: 'Speed / 80' },
      ],
    }
    expect(pickedTitles([item], { skates: ['v20'] })).toEqual(['Skates (Speed / 20)'])
    expect(pickedTitles([item], {})).toEqual(['Skates'])
  })
})
