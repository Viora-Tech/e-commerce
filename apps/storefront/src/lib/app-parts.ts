'use client'

/**
 * The browser parts of the apps' blocks and embeds, each fetched only by a page that draws it.
 * Stands in for `@commerce/blocks/app-parts`; how and why: `./section-parts.ts`.
 */
import dynamic from 'next/dynamic'

// delivery-checker
export const DeliveryCheckerBlock = dynamic(() =>
  import('@commerce/blocks/parts/delivery-checker').then((m) => m.DeliveryCheckerBlock),
)

// emi-offers
export const EmiOffersBlock = dynamic(() =>
  import('@commerce/blocks/parts/emi-offers').then((m) => m.EmiOffersBlock),
)

// loyalty
export const LoyaltyCartRedeem = dynamic(() =>
  import('@commerce/blocks/parts/loyalty').then((m) => m.LoyaltyCartRedeem),
)
export const LoyaltyLauncher = dynamic(() =>
  import('@commerce/blocks/parts/loyalty').then((m) => m.LoyaltyLauncher),
)
export const LoyaltyPricePoints = dynamic(() =>
  import('@commerce/blocks/parts/loyalty').then((m) => m.LoyaltyPricePoints),
)
export const LoyaltyProductPoints = dynamic(() =>
  import('@commerce/blocks/parts/loyalty').then((m) => m.LoyaltyProductPoints),
)
export const LoyaltyReferralPopup = dynamic(() =>
  import('@commerce/blocks/parts/loyalty').then((m) => m.LoyaltyReferralPopup),
)

// notify-me
export const NotifyMeBlock = dynamic(() =>
  import('@commerce/blocks/parts/notify-me').then((m) => m.NotifyMeBlock),
)

// preorder-countdown
export const PreorderCountdownBlock = dynamic(() =>
  import('@commerce/blocks/parts/preorder-countdown').then((m) => m.PreorderCountdownBlock),
)

// product-offers
export const ProductOffers = dynamic(() =>
  import('@commerce/blocks/parts/product-offers').then((m) => m.ProductOffers),
)

// quantity-breaks
export const QuantityBreakCards = dynamic(() =>
  import('@commerce/blocks/parts/quantity-breaks').then((m) => m.QuantityBreakCards),
)

// reviews-tab
export const ReviewsFloatingTab = dynamic(() =>
  import('@commerce/blocks/parts/reviews-tab').then((m) => m.ReviewsFloatingTab),
)
