import type {
  RolloutCatalogOption,
  RolloutMarketOption,
  RolloutThemeOption,
  RolloutView,
} from '@commerce/core'
import type { CheckoutBranding } from '@commerce/core/checkout-settings'

/** What the rollout page picks from, loaded by its server page. */
export type RolloutPageData = {
  /** The theme library, the live theme first. */
  themes: RolloutThemeOption[]
  /** The checkout as it is now; null when the member cannot read Settings. */
  checkout: { branding: CheckoutBranding; orderNotes: boolean; storeName: string } | null
  /** The store's markets, where an A/B test can be limited to; none without markets. */
  markets: RolloutMarketOption[]
  /** Every catalog with its settings now: what a Catalogs change picks from. */
  catalogs: RolloutCatalogOption[]
  /** Other rollouts with a start, for the timeline strip above the schedule. */
  timeline: TimelineRollout[]
}

/** A rollout as the timeline strip draws it. */
export type TimelineRollout = {
  id: string
  name: string
  kind: 'launch' | 'event'
  status: RolloutView['status']
  startsAt: Date
  endsAt: Date | null
}
