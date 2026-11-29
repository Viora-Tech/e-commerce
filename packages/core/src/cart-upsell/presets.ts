/** SOURCE OF TRUTH: Cart drawer looks and reward templates — WHAT: the five base looks the setup wizard offers (each sets background and text together, so no preset has unreadable text on a dark page) and the quick-start reward tiers / WHY: the wizard, the editor's Design tab and the rewards editor start from the same values */
import type { CartDrawerDesign, CartRewardTier, DesignPreset } from './schemas'

type Palette = Omit<CartDrawerDesign, 'preset' | 'overlayOpacity'>

export const DESIGN_PALETTES: Record<DesignPreset, Palette> = {
  clean: {
    background: '#ffffff',
    text: '#16181d',
    muted: '#6b6f78',
    line: '#e7e8eb',
    accent: '#16181d',
    accentText: '#ffffff',
    savings: '#1f7a3d',
    bar: '#16181d',
    overlay: '#0b0c0f',
  },
  ivory: {
    background: '#f7f3ec',
    text: '#2b2418',
    muted: '#7a6f5f',
    line: '#e6ddcf',
    accent: '#3a2e1f',
    accentText: '#f7f3ec',
    savings: '#3f7a3a',
    bar: '#a8763e',
    overlay: '#1d1710',
  },
  night: {
    background: '#14161b',
    text: '#f2f3f5',
    muted: '#9aa0ab',
    line: '#2a2e36',
    accent: '#f2f3f5',
    accentText: '#14161b',
    savings: '#5fd38d',
    bar: '#f2f3f5',
    overlay: '#000000',
  },
  electric: {
    background: '#ffffff',
    text: '#111633',
    muted: '#5c6383',
    line: '#e3e6f3',
    accent: '#2742f5',
    accentText: '#ffffff',
    savings: '#1c8a4d',
    bar: '#2742f5',
    overlay: '#0a0f2c',
  },
  natural: {
    background: '#fbfaf5',
    text: '#1e2a1c',
    muted: '#66705f',
    line: '#e4e6da',
    accent: '#2f4a2a',
    accentText: '#fbfaf5',
    savings: '#2f7a3a',
    bar: '#c9792b',
    overlay: '#141a12',
  },
}

/** A preset's design, keeping the overlay strength the merchant chose. */
export function designFromPreset(
  preset: DesignPreset,
  current: CartDrawerDesign,
): CartDrawerDesign {
  return { ...current, ...DESIGN_PALETTES[preset], preset }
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
