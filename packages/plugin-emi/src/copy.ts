/**
 * Shopper-facing copy for the EMI & pay later line and its plans list. It lives with the block
 * in `@commerce/blocks` (`data/emi-offers.ts`), which the client block reads directly; this
 * re-export keeps the app's own name for it. Never inline it in the block.
 */
export { emiOffersContent as emiOffersCopy } from '@commerce/blocks'
