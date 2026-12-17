/** SOURCE OF TRUTH: Cart drawer suggestion rules — WHAT: which rules fire for a cart's collections (`ruleTargetCollections`), the rule candidates in rule order without cart products (`orderRuleCandidates`), and the one-click starter rules matched to a store's collection titles (`starterRules`) / WHY: pure and browser-safe, so the storefront drawer and the admin editor share one reading and the order is unit-tested without a database */
import { newTierId } from './presets'
import { MAX_RULE_TARGETS, MAX_SUGGESTION_RULES, type SuggestionRule } from './schemas'

/** Most products one product's AI suggestions may hold once the merchant changed them by hand. */
export const MAX_EDITED_PICKS = 8

/**
 * The collections to suggest from, in order: for each rule (in the merchant's order) whose
 * trigger collection holds a cart product, its targets in their order. Each collection once;
 * rules still being set up (no trigger or no targets) never fire.
 */
export function ruleTargetCollections(
  rules: readonly SuggestionRule[],
  cartCollectionIds: Iterable<string>,
): string[] {
  const inCart = new Set(cartCollectionIds)
  const out: string[] = []
  for (const r of rules) {
    if (!r.triggerCollectionId || !inCart.has(r.triggerCollectionId)) continue
    for (const id of r.targetCollectionIds) if (!out.includes(id)) out.push(id)
  }
  return out
}

/**
 * Product ids from the target collections, collection by collection in `targets` order (each
 * collection's own product order kept), skipping `exclude` (the cart's products and ids already
 * picked) and repeats, at most `max`.
 */
export function orderRuleCandidates(
  targets: readonly string[],
  productsByCollection: ReadonlyMap<string, readonly string[]>,
  exclude: ReadonlySet<string>,
  max: number,
): string[] {
  const out: string[] = []
  for (const cid of targets) {
    for (const pid of productsByCollection.get(cid) ?? []) {
      if (out.length >= max) return out
      if (exclude.has(pid) || out.includes(pid)) continue
      out.push(pid)
    }
  }
  return out
}

type CollectionKind = 'mice' | 'skates' | 'grips' | 'glass' | 'mousepads'

/** The kind a collection title reads as (first match wins, so "Mouse skates" is skates). */
function kindOf(title: string): CollectionKind | null {
  const t = title.toLowerCase()
  if (t.includes('skate')) return 'skates'
  if (t.includes('grip')) return 'grips'
  if (t.includes('glass')) return 'glass'
  if (t.includes('mousepad') || t.includes('pad')) return 'mousepads'
  if (t.includes('mice') || t.includes('mouse')) return 'mice'
  return null
}

/** The starter set: what each kind of collection suggests, in order. */
const STARTERS: readonly { when: CollectionKind; suggest: readonly CollectionKind[] }[] = [
  { when: 'mice', suggest: ['skates', 'grips', 'mousepads'] },
  { when: 'glass', suggest: ['mice', 'skates'] },
  { when: 'mousepads', suggest: ['mice', 'skates'] },
  { when: 'skates', suggest: ['grips', 'skates'] },
]

/**
 * The starter rules for a store, from its collection titles: Mice suggest Skates, Grips and
 * Mousepads; Glass pads and Mousepads suggest Mice and Skates; Skates suggest Grips and Skates.
 * A kind the store has no collection for is left out; a rule left with no trigger or no
 * targets is dropped. The first collection of each kind is used.
 */
export function starterRules(
  collections: readonly { id: string; title: string }[],
  makeId: () => string = newTierId,
): SuggestionRule[] {
  const byKind = new Map<CollectionKind, string>()
  for (const c of collections) {
    const k = kindOf(c.title)
    if (k && !byKind.has(k)) byKind.set(k, c.id)
  }
  const out: SuggestionRule[] = []
  for (const s of STARTERS) {
    const trigger = byKind.get(s.when)
    const targets = [
      ...new Set(s.suggest.flatMap((k) => (byKind.has(k) ? [byKind.get(k) as string] : []))),
    ].slice(0, MAX_RULE_TARGETS)
    if (!trigger || targets.length === 0) continue
    out.push({ id: makeId(), triggerCollectionId: trigger, targetCollectionIds: targets })
  }
  return out.slice(0, MAX_SUGGESTION_RULES)
}
