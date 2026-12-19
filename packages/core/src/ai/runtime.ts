/** SOURCE OF TRUTH: AI runtime entry (`@commerce/core/ai-runtime`) — WHAT the server-only AI pieces of core: call admission and metering, writer photos, the bulk AI runner, the purchase document reader / WHY they import the AI SDK (through `@commerce/ai`), so they stay off the core barrel that the storefront and every other caller load */

export {
  type CartSuggestionsEstimate,
  cartSuggestionsEstimate,
  type RunCost,
  startNewProductRun,
} from '../cart-upsell/suggestion-estimate'
export { type RunAiJobOptions, runAiJob } from './bulk-write'
export { type ReadDocumentOptions, readPurchaseDocument } from './document-read'
export { type WriterPhoto, writerPhotos } from './photos'
export {
  type AiAdmission,
  type AiStoreFacts,
  admitAiCall,
  aiAllowanceLeft,
  aiStoreFacts,
  effectiveAiPlan,
} from './quota'
export {
  type SocialCaptionProductFacts,
  type SocialCaptionRun,
  type SocialCaptionStop,
  socialCaptionProductFacts,
  type WriteSocialCaptionOptions,
  writeSocialCaption,
} from './social-caption'
