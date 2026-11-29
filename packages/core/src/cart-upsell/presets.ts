/** SOURCE OF TRUTH: Cart drawer layouts and reward templates — WHAT: what each of the five layouts the setup wizard offers turns on, off and where (`applyLayout`), and the quick-start reward tiers / WHY: the wizard, the editor's Design tab and the rewards editor start from the same values; colours are never here, the drawer takes them from the store's theme */
import type { CartDrawerConfig, CartRewardTier, CartSectionKey, DrawerLayout } from './schemas'

/** Parts a layout switches on; Minimal switches every one of them off. */
const EXTRAS: readonly CartSectionKey[] = ['rewards', 'upsells']
/** Parts Minimal turns off: everything but the lines, the totals and Checkout. */
const MINIMAL_OFF: ReadonlySet<CartSectionKey> = new Set([
  'announcement',
  'timer',
  'rewards',
  'upsells',
  'addons',
  'discountCode',
  'savings',
  'trust',
  'paymentIcons',
])

/** The content group's order: Upsell-first puts the upsells above the lines. */
function contentOrder(sections: CartDrawerConfig['sections'], upsellsFirst: boolean) {
  const lines = sections.findIndex((s) => s.key === 'lineItems')
  const ups = sections.findIndex((s) => s.key === 'upsells')
  if (lines < 0 || ups < 0 || upsellsFirst === ups < lines) return sections
  const next = [...sections]
  const [a, b] = [next[lines], next[ups]] as [(typeof next)[number], (typeof next)[number]]
  next[lines] = b
  next[ups] = a
  return next
}

/**
 * A drawer set to `layout` (Upcart's and Essential's templates): Classic (rewards on top, lines,
 * an upsell carousel), Compact (tight lines, upsells as one-line rows), Upsell-first (bigger upsell
 * cards above the lines), Side panel (upsells in a column beside the drawer on desktop) and
 * Minimal (lines, totals and Checkout only). Words and rewards are kept.
 */
export function applyLayout(config: CartDrawerConfig, layout: DrawerLayout): CartDrawerConfig {
  const minimal = layout === 'minimal'
  const sections = contentOrder(
    config.sections.map((s) =>
      minimal && MINIMAL_OFF.has(s.key)
        ? { ...s, enabled: false }
        : !minimal && EXTRAS.includes(s.key)
          ? { ...s, enabled: true }
          : s,
    ),
    layout === 'upsellFirst',
  )
  return {
    ...config,
    sections,
    settings: { ...config.settings, layout },
    upsells: {
      ...config.upsells,
      layout: layout === 'compact' || layout === 'side' ? 'list' : 'carousel',
      placement: layout === 'side' ? 'side' : 'inside',
    },
  }
}

export const REWARD_TEMPLATES = ['free_shipping', 'percent', 'fixed', 'gift', 'ladder'] as const
export type RewardTemplate = (typeof REWARD_TEMPLATES)[number]

/** A short random tier id (`[a-z0-9]{8}`). */
export function newTierId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0')
}

const tier = (goal: number, reward: CartRewardTier['reward'], label: string): CartRewardTier => ({
  id: newTierId(),
  goal,
  reward,
  label,
  beforeText: 'Add {remaining} more to unlock {reward}',
  afterText: 'You unlocked {reward}',
  discountId: null,
})

/**
 * The tiers a quick-start template adds, for an amount goal near `basePaise` (the store's free
 * shipping threshold or ₹999). A gift template has no product yet: the editor asks for one.
 */
export function templateTiers(template: RewardTemplate, basePaise = 99_900): CartRewardTier[] {
  switch (template) {
    case 'free_shipping':
      return [tier(basePaise, { kind: 'free_shipping' }, 'Free shipping')]
    case 'percent':
      return [tier(basePaise * 2, { kind: 'percent', value: 1000 }, '10% off')]
    case 'fixed':
      return [tier(basePaise * 2, { kind: 'fixed', paise: 20_000 }, '₹200 off')]
    case 'gift':
      return []
    case 'ladder':
      return [
        tier(basePaise, { kind: 'free_shipping' }, 'Free shipping'),
        tier(basePaise * 2, { kind: 'percent', value: 500 }, '5% off'),
        tier(basePaise * 3, { kind: 'percent', value: 1000 }, '10% off'),
      ]
  }
}
