/** SOURCE OF TRUTH: Cart drawer suggestion rules tests. WHAT rules fire only for the cart's collections and keep rule order, candidates skip cart products and repeats and stop at the cap, starter rules match collection titles and skip what a store lacks, no rules parse as before. WHY the drawer must suggest in the merchant's order and never offer what is already in the cart. No database. */
import { describe, expect, it } from 'vitest'
import { parseCartDrawerConfig, type SuggestionRule } from './schemas'
import { orderRuleCandidates, ruleTargetCollections, starterRules } from './suggestion-rules'

const C = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MICE = C(1)
const SKATES = C(2)
const GRIPS = C(3)
const PADS = C(4)
const GLASS = C(5)

const rule = (id: string, trigger: string | null, targets: string[]): SuggestionRule => ({
  id,
  triggerCollectionId: trigger,
  targetCollectionIds: targets,
})

describe('ruleTargetCollections', () => {
  it('fires only rules whose trigger collection is in the cart, in rule order', () => {
    const rules = [
      rule('aaaa', SKATES, [GRIPS, SKATES]),
      rule('bbbb', MICE, [SKATES, GRIPS, PADS]),
      rule('cccc', GLASS, [MICE]),
    ]
    expect(ruleTargetCollections(rules, [MICE])).toEqual([SKATES, GRIPS, PADS])
    expect(ruleTargetCollections(rules, [MICE, SKATES])).toEqual([GRIPS, SKATES, PADS])
    expect(ruleTargetCollections(rules, [PADS])).toEqual([])
  })

  it('ignores rules still being set up', () => {
    const rules = [rule('aaaa', null, [GRIPS]), rule('bbbb', MICE, [])]
    expect(ruleTargetCollections(rules, [MICE])).toEqual([])
  })
})

describe('orderRuleCandidates', () => {
  const products = new Map([
    [SKATES, ['s1', 's2', 'cart1']],
    [GRIPS, ['g1', 's2', 'g2']],
  ])

  it('goes collection by collection, skipping cart products and repeats', () => {
    expect(orderRuleCandidates([SKATES, GRIPS], products, new Set(['cart1']), 12)).toEqual([
      's1',
      's2',
      'g1',
      'g2',
    ])
    expect(orderRuleCandidates([GRIPS, SKATES], products, new Set(['cart1']), 12)).toEqual([
      'g1',
      's2',
      'g2',
      's1',
    ])
  })

  it('stops at the cap and skips ids already picked', () => {
    expect(orderRuleCandidates([SKATES, GRIPS], products, new Set(['s1']), 2)).toEqual([
      's2',
      'cart1',
    ])
    expect(orderRuleCandidates([SKATES], products, new Set(), 0)).toEqual([])
  })
})

describe('starterRules', () => {
  let n = 0
  const id = () => `rule${++n}`

  it('matches the gaming starter set from collection titles', () => {
    const rules = starterRules(
      [
        { id: MICE, title: 'Gaming Mice' },
        { id: SKATES, title: 'Mouse Skates' },
        { id: GRIPS, title: 'Grip Tapes' },
        { id: PADS, title: 'Mousepads' },
        { id: GLASS, title: 'Glass Pads' },
      ],
      id,
    )
    expect(rules.map((r) => [r.triggerCollectionId, r.targetCollectionIds])).toEqual([
      [MICE, [SKATES, GRIPS, PADS]],
      [GLASS, [MICE, SKATES]],
      [PADS, [MICE, SKATES]],
      [SKATES, [GRIPS, SKATES]],
    ])
  })

  it('skips kinds the store does not have', () => {
    const rules = starterRules(
      [
        { id: MICE, title: 'MOUSE' },
        { id: SKATES, title: 'skates' },
      ],
      id,
    )
    expect(rules.map((r) => [r.triggerCollectionId, r.targetCollectionIds])).toEqual([
      [MICE, [SKATES]],
      [SKATES, [SKATES]],
    ])
    expect(starterRules([{ id: C(9), title: 'Keyboards' }], id)).toEqual([])
  })
})

describe('config', () => {
  it('has no rules by default, and keeps saved ones', () => {
    expect(parseCartDrawerConfig({})?.upsells.rules).toEqual([])
    const saved = parseCartDrawerConfig({
      upsells: { rules: [rule('abcd1234', MICE, [SKATES])] },
    })
    expect(saved?.upsells.rules).toEqual([rule('abcd1234', MICE, [SKATES])])
  })
})
