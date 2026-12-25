/** SOURCE OF TRUTH: `@commerce/core/recap` — WHAT: the Year recap app's browser-safe parts (settings shape and defaults, the story's slide types, the hour buckets) / WHY: the admin form and the storefront player use the server's own shapes without the database driver */

export * from './schemas'
export type {
  HourBucket,
  RecapProduct,
  RecapSlide,
  RecapStory,
} from './story'
export { hourBucket, rankStep } from './story'
