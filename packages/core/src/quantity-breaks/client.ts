/** SOURCE OF TRUTH: `@commerce/core/quantity-breaks` — WHAT: the Quantity breaks app's browser-safe parts (the deal's shape, its state, the settings) / WHY: the admin form validates with the server's own schema without the database driver */

export type { DealTestDay, DealTestDetail, DealTestTier } from './ab-results-detail'
export * from './ab-test'
export * from './extras'
export * from './schemas'
