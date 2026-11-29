import type { CartDrawerConfig } from '@commerce/core/cart-upsell'

/** The home's setup guide tasks, in order. */
export const SETUP_STEPS = ['look', 'rewards', 'upsells', 'addons', 'publish'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

/** Which setup tasks are done for this drawer (a saved draft means a layout was picked). */
export function stepsDone(draft: CartDrawerConfig, live: boolean): Record<SetupStep, boolean> {
  const on = (k: string) => draft.sections.some((s) => s.key === k && s.enabled)
  return {
    look: true,
    rewards: on('rewards') && draft.rewards.tiers.length > 0,
    upsells: on('upsells'),
    addons: on('addons'),
    publish: live,
  }
}
