/**
 * Sweep: an exported value (function/const/class — types are exempt) in `packages/<pkg>/src`
 * should have an importer somewhere else in the repo. A package's public entry (the
 * `exports` map in its `package.json`) counts as consumed as soon as anything imports
 * that package at all, since its individual named exports are its public API. Test-only
 * use doesn't count (a symbol used only from a `.test.ts` is still an orphan).
 *
 * Ratchet: today's orphans are frozen in ALLOWLIST (grouped by file, one reason each —
 * "no external importer today"; each is a candidate for deletion or for wiring up).
 * A newly-added export with no importer fails the sweep.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { exportedValues, listFiles, loadSourceFile, parseImports, ROOT, toRel } from './walk'

type AllowEntry = { file: string; names: string[]; reason: string }

const ALLOWLIST: AllowEntry[] = [
  {
    file: 'packages/blocks/src/video-play.ts',
    names: ['isLightOnData'],
    reason: 'in use inside video-play.ts; exported for its own test (Data Saver and 2G rule)',
  },
  {
    file: 'packages/core/src/order/staff-cancel.ts',
    names: ['CancellationChargeRefused'],
    reason: 'thrown by cancelOrderByStaff; exported so edit.test.ts can assert the refusal type',
  },
  {
    file: 'packages/blocks/src/components/loyalty/loyalty-placements.tsx',
    names: ['LoyaltyPlacements'],
    reason:
      'in use: loyalty-launcher.tsx loads it with a dynamic import, which the sweep does not follow',
  },
  {
    file: 'packages/core/src/shipping/label-content-bounds.ts',
    names: ['labelContentBounds'],
    reason:
      'in use: label-sheet.ts loads it with a dynamic import, which the sweep does not follow',
  },
  {
    file: 'packages/core/src/order/sale-cost-backfill.ts',
    names: ['backfillMissingSaleCosts'],
    reason: 'in use: scripts/backfill-sale-costs.ts, run by hand',
  },
  {
    file: 'packages/core/src/theme/waimers-blocks.ts',
    names: ['waimersLook'],
    reason: 'in use: scripts/waimers-native/seed-draft.ts, run by hand',
  },
  {
    file: 'packages/db/src/auth-schema.ts',
    names: ['mobileSession', 'mobileRefreshToken', 'mobilePush'],
    reason: 'in use: the phone app sign-in and alerts read these tables through authSchema',
  },
  // Used only by a test beside their own module (owner's yes, 19 Dec 2026). List each name; the
  // row must say which test. An export nothing uses at all does not belong here.
  {
    file: 'packages/ai/src/works-with.ts',
    names: ['fitLists'],
    reason:
      'the works-with and does-not-work-with word lists behind the cart suggestion check; used in the module, exported for cart-suggestions.test.ts',
  },
  {
    file: 'packages/api/src/services/ai/assistant/variant-facts.ts',
    names: ['priceBeforeGst'],
    reason:
      "one unit's price without GST, rounded to the paisa; used in the module, exported for ai-variant-facts.test.ts",
  },
  {
    file: 'packages/api/src/services/ai/model-failure.ts',
    names: ['modelFailureFields'],
    reason:
      'the fields logged for a failed AI call; used in the module, exported for ai-model-failure.test.ts',
  },
  {
    file: 'packages/api/src/services/ai/periods.ts',
    names: ['spanText'],
    reason:
      'the words for a date span ("28 Nov – 5 Dec") in AI answers; used in the module, exported for ai-periods.test.ts',
  },
  {
    file: 'packages/api/src/services/home-facts.service.ts',
    names: ['paymentMixMethod'],
    reason:
      'which payment method an order counts under on the home card; used in the module, exported for home-facts.test.ts',
  },
  {
    file: 'packages/api/src/services/ndr-queue.service.ts',
    names: ['sendBackWay'],
    reason:
      'which call sends a failed parcel back, per courier; used in the module, exported for ndr-queue.test.ts',
  },
  {
    file: 'packages/api/src/services/order-list-page.service.ts',
    names: ['rowCourierReturns', 'rowLabelHref'],
    reason:
      "an order row's Return to sender flag and Print label link; used in the module, exported for order-list-label-href.test.ts",
  },
  {
    file: 'packages/api/src/services/reports/payback-calc.ts',
    names: ['variantPutIn', 'paybackStatus'],
    reason:
      'the money put in and the status rule of the Product payback report; used in the module, exported for product-payback.test.ts',
  },
  {
    file: 'packages/blocks/src/app-blocks/emi-deals-view.ts',
    names: ['discountSavingPaise'],
    reason:
      'what a discount takes off one item on the EMI deals card; used in the module, exported for emi-deals-view.test.ts',
  },
  {
    file: 'packages/blocks/src/app-blocks/emi-offers-view.ts',
    names: ['wholeRupeesPaise'],
    reason:
      'the whole-rupee rounding of EMI totals; used in the module, exported for emi-offers-view.test.ts',
  },
  {
    file: 'packages/blocks/src/app-blocks/emi-offers-view.ts',
    names: ['cheapestPlan', 'planInterestPaise'],
    reason:
      "the cheapest EMI plan and a plan's interest: no shipped code uses it, only emi-offers-view.test.ts (delete it, or wire it up)",
  },
  {
    file: 'packages/blocks/src/app-blocks/emi-sheet-view.ts',
    names: ['compareBanks', 'defaultMonths'],
    reason:
      "the EMI sheet's bank order and the tenure picked first; used in the module, exported for emi-offers-view.test.ts",
  },
  {
    file: 'packages/blocks/src/components/blocks-kit/kit-form-field.tsx',
    names: ['fieldName'],
    reason:
      'the post name of a form field (contact[email] and so on); used in the module, exported for blocks-kit-frames.test.tsx',
  },
  {
    file: 'packages/blocks/src/components/blocks-kit/marquee-follow.ts',
    names: ['wantedRate'],
    reason:
      "the marquee speed a frame's scrolling asks for; used in the module, exported for blocks-kit-brand.test.tsx",
  },
  {
    file: 'packages/blocks/src/components/blocks-kit/scheme.ts',
    names: ['SCHEME_BRIDGE'],
    reason:
      'the Blocks colour to scheme variable map; used in the module, exported for blocks-kit-scheme.test.ts',
  },
  {
    file: 'packages/blocks/src/components/blocks-kit/unbox-play.ts',
    names: ['BOX_PARTS'],
    reason:
      'how each part of the unboxing box moves at a frame; used in the module, exported for blocks-kit-unbox.test.tsx',
  },
  {
    file: 'packages/blocks/src/components/blocks-theme/blocks-theme-styles.ts',
    names: ['paddingStyle', 'FOOTER_INNER'],
    reason:
      "a block's padding in rem and the footer's page-width box; used in the module, exported for blocks-theme.test.tsx",
  },
  {
    file: 'packages/blocks/src/components/loyalty/loyalty-format.ts',
    names: ['rewardGlyph'],
    reason:
      'the icon picked for a reward type: no shipped code uses it, only loyalty-widget.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/blocks/src/sections/blocks-kit-orbit.tsx',
    names: ['orbitProduct'],
    reason:
      'which in-stock product an orbit place shows today; used in the module, exported for blocks-kit-orbit.test.tsx',
  },
  {
    file: 'packages/blocks/src/sections/blocks-kit-store.tsx',
    names: ['stockCounter'],
    reason:
      'how the store section counts products in stock; used in the module, exported for blocks-kit-store.test.tsx',
  },
  {
    file: 'packages/blocks/src/write-up.ts',
    names: ['labelRow'],
    reason:
      'a "Label: value" line of a product write-up as a spec row; used in the module, exported for waimers-product-page.test.tsx',
  },
  {
    file: 'packages/core/src/billing/founding-offer.ts',
    names: ['canTakeFoundingPlace'],
    reason:
      'whether a sign-up still gets a founding offer place; used in the module, exported for founding-offer.test.ts',
  },
  {
    file: 'packages/core/src/cart-upsell/app-settings.ts',
    names: ['parseCartUpsellSettings'],
    reason:
      'the Cart drawer settings with defaults for missing or bad values; used in the module, exported for drawer-colours.test.ts',
  },
  {
    file: 'packages/core/src/cart/buyable.ts',
    names: ['buyState'],
    reason:
      'how one unit of a variant sells now, or null when it cannot; used in the module, exported for buyable.test.ts',
  },
  {
    file: 'packages/core/src/customers/newsletter.ts',
    names: ['cleanNewsletterInterests'],
    reason:
      'the cleaning of interest values a signup form sent; used in the module, exported for newsletter.test.ts',
  },
  {
    file: 'packages/core/src/discounts/usage.ts',
    names: ['OVER_LIMIT_NOTE'],
    reason:
      'the timeline note for a discount used past its limit; used in the module, exported for checkout-draft-coupon.test.ts and place-order.test.ts',
  },
  {
    file: 'packages/core/src/domains/one-hop-apex.ts',
    names: ['oneHopApexConfig'],
    reason:
      'the Traefik config rewrite that gives a root domain one redirect; used in the module, exported for one-hop-apex.test.ts',
  },
  {
    file: 'packages/core/src/home-metrics/targets.ts',
    names: ['isRateMetric'],
    reason:
      'which target metrics are rates and not totals; used in the module, exported for targets.test.ts',
  },
  {
    file: 'packages/core/src/inbox/conversations-send.ts',
    names: ['assertWhatsappSendable'],
    reason:
      'the WhatsApp 24-hour window check before a reply; used in the module, exported for whatsapp-send.test.ts',
  },
  {
    file: 'packages/core/src/inbox/training.ts',
    names: ['INBOX_TRAINING_MAX', 'INBOX_TRAINING_QUESTIONS'],
    reason:
      'the cap on picked replies and the simulated shopper questions; used in the module, exported for training.test.ts',
  },
  {
    file: 'packages/core/src/inbox/whatsapp-send.ts',
    names: [
      'INBOX_WHATSAPP_ATTEMPTS',
      'whatsappTextChannel',
      'WHATSAPP_NOT_CONNECTED',
      'whatsappSendOutcome',
    ],
    reason:
      'the tries, channel pick, not-connected words and saved outcome of an Inbox WhatsApp reply; used in the module, exported for whatsapp-send.test.ts',
  },
  {
    file: 'packages/core/src/inbox/whatsapp-template-fill.ts',
    names: ['templatePlaceholders'],
    reason:
      'the placeholder numbers found in a WhatsApp template body; used in the module, exported for whatsapp-template-fill.test.ts',
  },
  {
    file: 'packages/core/src/inbox/whatsapp-template-fill.ts',
    names: ['EMPTY_TEMPLATE_FACTS'],
    reason:
      'the template facts with nothing known: no shipped code uses it, only whatsapp-template-fill.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/core/src/inventory/shared-stock-rules.ts',
    names: ['unitsFrom'],
    reason:
      "whole bundle units one component's free stock makes; used in the module, exported for shared-stock-rules.test.ts",
  },
  {
    file: 'packages/core/src/inventory/shared-stock.ts',
    names: ['BundleError'],
    reason:
      'error class: callers read its code, the test asserts the class; used in the module, exported for shared-stock.test.ts',
  },
  {
    file: 'packages/core/src/loyalty/install.ts',
    names: ['STARTER_REWARDS'],
    reason:
      'the rewards a new loyalty program starts with; used in the module, exported for install.test.ts',
  },
  {
    file: 'packages/core/src/marketing/ad-click.ts',
    names: ['metaAdClickOf', 'googleAdClickOf'],
    reason:
      'the Meta and Google ad a landing URL came from; used in the module, exported for visit-source.test.ts',
  },
  {
    file: 'packages/core/src/markets/courier-zone.ts',
    names: ['planCourierZone'],
    reason:
      "the pure plan of which countries a market's courier zone gains; used in the module, exported for courier-zone.test.ts",
  },
  {
    file: 'packages/core/src/markets/shipping-coverage.ts',
    names: ['marketShippingCoverage'],
    reason:
      "which of a market's countries its shipping zones cover; used in the module, exported for shipping-coverage.test.ts",
  },
  {
    file: 'packages/core/src/media/compact-video.ts',
    names: [
      'SMALL_VIDEO_BYTES',
      'BACKFILL_PRIORITY',
      'isVideoUrl',
      'POSTER_WIDTH',
      'POSTER_PORTRAIT_WIDTH',
    ],
    reason:
      'the size limits, queue priority and video address check of the small video copies; used in the module, exported for compact-video.test.ts',
  },
  {
    file: 'packages/core/src/member-account/report-compose.ts',
    names: ['pointChange'],
    reason:
      "a rate's change in percentage points in the store report email; used in the module, exported for report-compose.test.ts",
  },
  {
    file: 'packages/core/src/member-account/report-periods.ts',
    names: ['isoWeek', 'weeklyPeriod', 'monthlyPeriod'],
    reason:
      'the week number and the weekly and monthly ranges of the store report email; used in the module, exported for report-periods.test.ts and report-compose.test.ts',
  },
  {
    file: 'packages/core/src/notifications/emails-stopped.ts',
    names: ['emailsStopped'],
    reason:
      'the rule for when an "emails stopped" alert is due; used in the module, exported for emails-stopped.test.ts',
  },
  {
    file: 'packages/core/src/notifications/resend-confirmation.ts',
    names: ['ConfirmationNotResendable'],
    reason:
      'error class: callers read its code, the test asserts the class; used in the module, exported for resend-confirmation.test.ts',
  },
  {
    file: 'packages/core/src/order/checkout-draft-take-over.ts',
    names: ['TAKE_OVER_NOTE', 'foldPaymentAdjustment'],
    reason:
      'the timeline line and the payment adjustment fold of a checkout taken over by staff; used in the module, exported for checkout-draft-take-over.test.ts',
  },
  {
    file: 'packages/core/src/order/draft-market.ts',
    names: ['DraftNoMarket', 'DraftCodAbroad'],
    reason:
      'error classes shown to staff as is, the test asserts each class; used in the module, exported for draft-abroad.test.ts',
  },
  {
    file: 'packages/core/src/order/place-order-market.ts',
    names: ['marketRefusal'],
    reason:
      'why an order may not ship to a country from its market; used in the module, exported for place-order-market-refusal.test.ts',
  },
  {
    file: 'packages/core/src/order/profit-estimates.ts',
    names: ['isAbroadCountry', 'estimateDeliveryAbroad', 'insuranceBeforeGst'],
    reason:
      'the abroad check, abroad delivery estimate and insurance cost of order profit; used in the module, exported for profit-estimates.test.ts',
  },
  {
    file: 'packages/core/src/order/profit-fee-averages.ts',
    names: ['feeAverageKey'],
    reason:
      "the fee card row a payment's fee is averaged under; used in the module, exported for profit-service.test.ts",
  },
  {
    file: 'packages/core/src/order/profit-gst.ts',
    names: ['gstInsideTotal'],
    reason:
      "the GST inside a tax-inclusive total, from each line's rate; used in the module, exported for profit.test.ts",
  },
  {
    file: 'packages/core/src/order/replacement-sql.ts',
    names: ['newMoneyPaise'],
    reason:
      'the newMoney rule for figures already read into code: no shipped code uses it, only replacement.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/core/src/order/store-scope.ts',
    names: ['OrderStoreMismatch', 'orderPaymentElsewhere'],
    reason:
      "the cross-store guard's error class and its other-store payment check; used in the module, exported for cross-store-webhook.test.ts and cross-store-cancel.test.ts",
  },
  {
    file: 'packages/core/src/payments/attempt-cap.ts',
    names: ['FAILED_TRIES_PER_HOUR', 'FAILED_TRIES_WINDOW_MS'],
    reason:
      'the cap on failed payment tries and its window; used in the module, exported for attempt-cap.test.ts',
  },
  {
    file: 'packages/core/src/payments/confirm.ts',
    names: ['TAKEN_OVER_PAYMENT_NOTE'],
    reason:
      'the timeline line for a payment on an old, taken-over link; used in the module, exported for checkout-draft-take-over.test.ts',
  },
  {
    file: 'packages/core/src/payments/draft-recovery.ts',
    names: ['draftCheckDue'],
    reason:
      'which minute ticks ask the gateway about an unpaid draft; used in the module, exported for draft-recovery.test.ts',
  },
  {
    file: 'packages/core/src/platform-apps/whatsapp-app-sync.ts',
    names: ['WHATSAPP_APP_SYNC_MAX_ATTEMPTS', 'appSyncNeeds', 'appSyncDue', 'runWhatsappAppSync'],
    reason:
      'the tries, owed asks, due check and one round of the WhatsApp Business app sync; used in the module, exported for whatsapp-coexistence.test.ts',
  },
  {
    file: 'packages/core/src/platform-apps/whatsapp-inbound.ts',
    names: ['incomingWhatsappContent'],
    reason:
      'the words the Inbox shows for one incoming WhatsApp message; used in the module, exported for whatsapp-inbound.test.ts',
  },
  {
    file: 'packages/core/src/platform-apps/whatsapp-reports.ts',
    names: ['isOptOutReply'],
    reason:
      'whether a reply is only an opt-out word; used in the module, exported for whatsapp-reports.test.ts',
  },
  {
    file: 'packages/core/src/push/mobile-deliver.ts',
    names: ['EXPO_PUSH_URL'],
    reason:
      "the Expo push address, which the test's fake fetch checks; used in the module, exported for mobile-deliver.test.ts",
  },
  {
    file: 'packages/core/src/redirects/broken-links.ts',
    names: ['handleSimilarity'],
    reason:
      'the word overlap score behind broken link suggestions; used in the module, exported for broken-links.test.ts',
  },
  {
    file: 'packages/core/src/returns/aftercare.fixture.ts',
    names: ['seedSwapShop', 'placeOrder', 'storeRunner'],
    reason: 'test-only shop, order and runner shared by the exchange and warranty suites',
  },
  {
    file: 'packages/core/src/returns/preferences.ts',
    names: ['exchangeOptions'],
    reason:
      'the in-stock variants a shopper can swap an order line to; used in the module, exported for preferences.test.ts',
  },
  {
    file: 'packages/core/src/sales-channels/reconcile.ts',
    names: ['staleCatalogIds', 'metaCatalogEntries'],
    reason:
      'which Meta catalog items to delete and the paged catalog read; used in the module, exported for reconcile.test.ts',
  },
  {
    file: 'packages/core/src/sales-channels/refresh.ts',
    names: ['REFRESH_AFTER_MS'],
    reason:
      "how old a catalog item's last send may be; used in the module, exported for refresh.test.ts",
  },
  {
    file: 'packages/core/src/seo/assistant/apply.ts',
    names: ['fitChars', 'wordsIn', 'fitWords'],
    reason:
      'the length rules for AI-written search titles and snippets; used in the module, exported for apply.test.ts',
  },
  {
    file: 'packages/core/src/seo/assistant/opportunity.ts',
    names: ['positionWeight', 'inOpportunityBand', 'opportunityScore'],
    reason:
      'the position weight, band and score of an SEO opportunity; used in the module, exported for opportunity.test.ts',
  },
  {
    file: 'packages/core/src/shipping/actual-charge.ts',
    names: ['dueForChargeAsk'],
    reason:
      "when a sweep asks the courier for a parcel's billed charge; used in the module, exported for actual-charge.test.ts",
  },
  {
    file: 'packages/core/src/shipping/add-tracking.ts',
    names: ['AddTrackingRefused'],
    reason:
      'error class shown to staff as is, the test asserts the class; used in the module, exported for add-tracking.test.ts',
  },
  {
    file: 'packages/core/src/shipping/apply-tracking.ts',
    names: ['storableTracking'],
    reason:
      'the tracking with every date made safe to store; used in the module, exported for storable-tracking.test.ts',
  },
  {
    file: 'packages/core/src/shipping/awb-change.ts',
    names: ['awbChangedNoteBody'],
    reason:
      'the order note for a changed tracking number; used in the module, exported for awb-change.test.ts',
  },
  {
    file: 'packages/core/src/shipping/booking-truth.ts',
    names: ['COURIER_SLOT'],
    reason:
      'the marker for a pickup the courier scheduled itself; used in the module, exported for booking-truth.test.ts',
  },
  {
    file: 'packages/core/src/shipping/courier-calculated.ts',
    names: [
      'courierParcelFor',
      'COURIER_FAILURE_TTL_MS',
      'courierRateId',
      'courierQuote',
      'expandCourierRate',
    ],
    reason:
      'the parcel, failure pause, rate id, cached quote and rate expansion of courier-calculated rates; used in the module, exported for courier-calculated.test.ts',
  },
  {
    file: 'packages/core/src/shipping/courier-calculated.ts',
    names: ['clearCourierQuoteCache'],
    reason: 'test hook that empties the per-process quote cache between tests',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/booking.ts',
    names: ['savedRouteRow'],
    reason:
      'the rate row of the route saved at checkout; used in the module, exported for booking.test.ts',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/insurance.ts',
    names: ['isPartOfParcel'],
    reason:
      'whether Ship now is asked for only part of the parcel; used in the module, exported for insurance.test.ts',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/labels.ts',
    names: ['speedWord'],
    reason:
      "Air or the speed word in a courier route's label; used in the module, exported for resolve-checkout.test.ts",
  },
  {
    file: 'packages/core/src/shipping/manifest-pdf.ts',
    names: ['manifestDate', 'manifestMoney', 'manifestCells'],
    reason:
      'the date, money and table cells of a courier manifest; used in the module, exported for manifest-sheet.test.ts',
  },
  {
    file: 'packages/core/src/shipping/shipment-cancel.ts',
    names: ['PickupScheduledByCourier', 'CourierTakesNoRto'],
    reason:
      'error classes: callers read the code, the test asserts each class; used in the module, exported for pickup-leave.test.ts',
  },
  {
    file: 'packages/core/src/shipping/untracked-flag.ts',
    names: ['UNTRACKED_GRACE_MS', 'untrackedNoteBody'],
    reason:
      'the wait before, and the words of, the courier has no record note; used in the module, exported for untracked-flag.test.ts',
  },
  {
    file: 'packages/core/src/shopper-login/staff-sign-in.ts',
    names: ['STAFF_SIGN_IN_TTL_MS', 'STAFF_SESSION_TTL_MS', 'staffSignInNote'],
    reason:
      'the lifetimes and the timeline line of staff signing in as a customer; used in the module, exported for staff-sign-in.test.ts',
  },
  {
    file: 'packages/core/src/testing/delivery-options-fixtures.ts',
    names: ['NOW', 'POLICY', 'svc', 'STANDARD', 'EXPRESS', 'traceOf'],
    reason: 'test-only clock, policy and courier services shared by the Delivery options suites',
  },
  {
    file: 'packages/core/src/theme-import/product-fields.ts',
    names: ['breadcrumbCollection'],
    reason:
      "which collection an imported theme's breadcrumb names; used in the module, exported for product-fields.test.ts",
  },
  {
    file: 'packages/core/src/theme/block-tree.ts',
    names: [
      'walkTree',
      'treeIds',
      'findInTree',
      'treeHeight',
      'treeDepth',
      'removeFromTree',
      'insertInTree',
      'moveInTree',
      'withUniqueIds',
    ],
    reason:
      'the block tree edits (find, insert, move, remove, unique ids): no shipped code uses it, only blocks-theme-defaults.test.ts, blocks-theme-pages.test.ts and blocks-theme.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/core/src/theme/blocks-theme-defaults.ts',
    names: ['BLOCKS_THEME_TYPES', 'BLOCKS_DEFAULTS', 'blocksFooterSection'],
    reason:
      "the Blocks theme's types, default settings and starter footer, compared with the sections' own defaults; used in the module, exported for blocks-theme-defaults.test.ts, blocks-theme.test.ts and blocks-footer-styles.test.tsx",
  },
  {
    file: 'packages/core/src/theme/blocks-theme-pages.ts',
    names: ['BLOCKS_PAGE_TEMPLATES'],
    reason:
      'the list of page templates the Blocks theme draws: no shipped code uses it, only blocks-theme-defaults.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/core/src/theme/blocks-tokens.ts',
    names: ['readableOn'],
    reason:
      'black or white text, whichever reads better on a colour; used in the module, exported for blocks-theme.test.ts',
  },
  {
    file: 'packages/core/src/theme/template-cover.ts',
    names: ['templateCover'],
    reason:
      'the first of templateCovers: no shipped code uses it, only template-cover.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/core/src/theme/waimers-blocks.ts',
    names: ['WAIMERS_BLOCKS_TOKENS'],
    reason:
      'the Blocks tokens inside waimersLook; used in the module, exported for waimers-blocks.test.ts',
  },
  {
    file: 'packages/core/src/theme/waimers-blocks.ts',
    names: ['WAIMERS_SCHEMES'],
    reason:
      'the Waimers colour schemes as an id and name list: no shipped code uses it, only waimers-blocks.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/db/src/purchasing-schema.ts',
    names: ['PURCHASE_LINE_KIND_VALUES'],
    reason:
      "the purchase order line kinds, used as the column's enum; used in the module, exported for landed-cost.test.ts",
  },
  {
    file: 'packages/db/src/storefront-cache.ts',
    names: ['STOREFRONT_LISTENER_NAME'],
    reason:
      'the database session name of a stock-aware storefront listener; used in the module, exported for storefront-cache.test.ts',
  },
  {
    file: 'packages/invoices/src/templates/polish-totals.tsx',
    names: ['rupeeRows'],
    reason:
      "the rows of the invoice's totals box; used in the module, exported for polish-template.test.ts",
  },
  {
    file: 'packages/notifications-whatsapp/src/template-specs.ts',
    names: ['MIN_FIXED_WORDS_PER_PARAM', 'fixedWordCount'],
    reason:
      'the fixed-words rule Meta applies to template bodies; used in the module, exported for whatsapp-templates.test.ts',
  },
  {
    file: 'packages/notifications/src/samples-order.ts',
    names: ['figmaInvoiceLink'],
    reason:
      'the sample invoice link: no shipped code uses it, only contact-blocks.test.ts (delete it, or wire it up)',
  },
  {
    file: 'packages/payments-cashfree/src/charges.ts',
    names: ['settledBaseOf'],
    reason:
      'the rupees Cashfree settled a foreign payment at; used in the module, exported for charges.test.ts',
  },
  {
    file: 'packages/payments-razorpay/src/razorpay.ts',
    names: ['buildAbroadDisplayConfig'],
    reason:
      "the Razorpay window's methods for an order in a foreign currency; used in the module, exported for presentment.test.ts",
  },
  {
    file: 'packages/plugin-affiliates/src/portal-activity.ts',
    names: ['unitFor', 'periodsBetween', 'fillActivity'],
    reason:
      'the bar size, periods and sums of the affiliate activity chart; used in the module, exported for portal-activity.test.ts',
  },
  {
    file: 'packages/plugin-back-in-stock/src/analytics.ts',
    names: ['previousPeriod'],
    reason:
      'the equal-length period before the one shown; used in the module, exported for analytics.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/email-documents.ts',
    names: ['testCopyLabel'],
    reason:
      'the subject words of a test copy of a document; used in the module, exported for order-states.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/record-without-details.ts',
    names: ['recordWithoutDetails'],
    reason:
      'turns a queued draft into an invoice issued elsewhere without number or date; used in the module, exported for record-without-details.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/void-unshipped.ts',
    names: ['voidable', 'docLabel'],
    reason:
      'which documents a cancel may touch and how each is named; used in the module, exported for void-unshipped.test.ts',
  },
  {
    file: 'packages/plugin-social/src/automation-rules.ts',
    names: ['postedRecently'],
    reason:
      'the no-repeat rule of social automations; used in the module, exported for automations.test.ts',
  },
  {
    file: 'packages/plugin-social/src/caption-template.ts',
    names: ['templateCaption'],
    reason:
      'the fixed caption used without AI; used in the module, exported for automations.test.ts',
  },
  {
    file: 'packages/plugin-social/src/graph.ts',
    names: ['appSecretProof', 'usageFromHeaders'],
    reason:
      "the app secret proof and the usage percentage read from Meta's headers; used in the module, exported for meta.test.ts",
  },
  {
    file: 'packages/plugin-social/src/limits.ts',
    names: ['IG_DAILY_LIMIT', 'INSTAGRAM_LINK_LINE'],
    reason:
      "Instagram's daily post limit and its link in bio line; used in the module, exported for scheduler.test.ts and automations.test.ts",
  },
  {
    file: 'packages/plugin-social/src/stock-rules.ts',
    names: ['isSoldOut'],
    reason:
      'the sold-out rule that skips a social post; used in the module, exported for scheduler.test.ts',
  },
  {
    file: 'packages/shipping-delhivery/src/label-pickup.ts',
    names: ['packingSlipRefusal'],
    reason:
      "Delhivery's own words on a packing slip with no PDF; used in the module, exported for label-errors-ist.test.ts",
  },
  {
    file: 'packages/shipping-rapidshyp/src/order-info.ts',
    names: ['readOrderInfo'],
    reason:
      "the shipment line read from RapidShyp's order answer; used in the module, exported for rapidshyp.test.ts",
  },
  {
    file: 'packages/shipping-rapidshyp/src/rapidshyp.ts',
    names: ['LABEL_RETRY_WAITS_MS'],
    reason: 'the pauses between label asks; used in the module, exported for wallet-label.test.ts',
  },
  {
    file: 'packages/shipping-rapidshyp/src/wallet.ts',
    names: ['walletBalanceIn'],
    reason:
      'the wallet balance quoted in a RapidShyp remark; used in the module, exported for wallet-label.test.ts',
  },
  {
    file: 'packages/shipping-rapidshyp/src/weight.ts',
    names: ['expectedGrams', 'readWeight'],
    reason:
      'the weight RapidShyp should bill and the reading of what it applied; used in the module, exported for applied-weight.test.ts',
  },
  {
    file: 'packages/shipping-shiprocket/src/billed.ts',
    names: ['billedChargeOf'],
    reason:
      "the bill read from Shiprocket's order answer; used in the module, exported for billed.test.ts",
  },
  {
    file: 'packages/shipping-shiprocket/src/booked.ts',
    names: ['chargeOf'],
    reason:
      "the booked parcel's charge read from Shiprocket's answer; used in the module, exported for booked-cod.test.ts",
  },
  {
    file: 'packages/core/src/store-search/questions.ts',
    names: ['STORE_SEARCH_QUESTIONS'],
    reason:
      'the 30 test questions run by scripts/store-search-questions.ts (scripts are not counted)',
  },
  {
    file: 'packages/core/src/store-search/search.ts',
    names: ['rankHits'],
    reason:
      'pure ranking step of searchStore (per-kind cap, kind weights), asserted directly by search.test.ts',
  },
  {
    file: 'packages/core/src/store-search/snippet.ts',
    names: ['wordMatches'],
    reason: 'pure stem-to-word match inside searchSnippet, asserted directly by search.test.ts',
  },
  {
    file: 'packages/core/src/sales-channels/agent-store.ts',
    names: ['groupAgentProducts'],
    reason:
      'pure grouping step of searchAgentProducts and agentProduct, asserted directly by knowledge.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/sales-register-xlsx.ts',
    names: [
      'GOODS_HEADERS',
      'SERVICE_HEADERS',
      'INTERNATIONAL_HEADERS',
      'CREDIT_NOTE_HEADERS',
      'SUMMARY_HEADERS',
    ],
    reason:
      'the CA sales register headers, used in the module and asserted directly by sales-register.test.ts',
  },
  {
    file: 'packages/core/src/catalog/search-words.ts',
    names: ['VOCABULARY_MAX_ENTRIES', 'searchVocabulary', 'clearSearchVocabularies'],
    reason:
      'the cap and searchVocabulary are used in the module; clearSearchVocabularies is search-words.test.ts resetting the cache between tests',
  },
  {
    file: 'packages/core/src/accounts/orders.ts',
    names: ['shopperPayment'],
    reason:
      'used in the module; shopper-payment.test.ts checks the Partly refunded wording (#1605)',
  },
  {
    file: 'packages/plugin-back-in-stock/src/messages.ts',
    names: ['BACK_IN_STOCK_CONFIRM_PATH', 'BACK_IN_STOCK_UNSUBSCRIBE_PATH'],
    reason:
      'used in the module; messages.test.ts checks them against the storefront route folders (#1588)',
  },
  {
    file: 'packages/core/src/domains/edge-purge.ts',
    names: [
      'PURGE_QUIET_MS',
      'PURGE_MAX_WAIT_MS',
      'PURGE_MIN_GAP_MS',
      'PURGE_SOFT_DELAY_MS',
      'PURGE_HOSTS_PER_CALL',
    ],
    reason: 'timing constants used in the module and asserted directly by edge-purge.test.ts',
  },
  {
    file: 'packages/db/src/storefront-cache.ts',
    names: ['STOREFRONT_START_PAYLOAD', 'announceStorefrontStart'],
    reason:
      'announceStorefrontStart is loaded by a dynamic import in apps/storefront/src/instrumentation.ts, which the sweep does not follow; the payload is its constant',
  },
  {
    file: 'packages/core/src/media/settings.ts',
    names: ['storageDefaultsFromEnv'],
    reason: 'used in the module and asserted directly by service.test.ts',
  },
  {
    file: 'packages/core/src/customers/store-credit-expiry.ts',
    names: ['dueLots'],
    reason:
      'the pure ledger replay, used in the module and asserted directly by store-credit-expiry.test.ts',
  },
  {
    file: 'packages/core/src/customers/store-credit-return.ts',
    names: ['splitReturn'],
    reason:
      'how returned credit is split over its original expiry dates, used in the module and asserted directly by store-credit-return.test.ts',
  },
  {
    file: 'packages/core/src/customers/store-credit-gift-cards.ts',
    names: ['moveGiftCardToStoreCredit'],
    reason:
      'one card, used by moveGiftCardsToStoreCredit in the module and asserted directly (concurrency) by store-credit-gift-cards.test.ts',
  },
  {
    file: 'packages/core/src/order/parcel-availability.ts',
    names: ['availabilityOf'],
    reason:
      'the pure rule, used in the module and asserted directly by parcel-availability.test.ts',
  },
  {
    file: 'packages/core/src/pixels/meta.ts',
    names: ['verifyMetaToken'],
    reason: 'used in the module and asserted directly by meta.test.ts',
  },
  {
    file: 'packages/core/src/theme-import/import-media.ts',
    names: ['videoNamesOf'],
    reason: 'used in the module and asserted directly by static-blocks.test.ts',
  },
  {
    file: 'packages/plugin-affiliates/src/stats.ts',
    names: ['ledgerCsvCell'],
    reason: 'used by ledgerCsv in the module and asserted directly by csv-injection.test.ts',
  },
  {
    file: 'packages/core/src/order/draft-reserve.ts',
    names: ['DraftHoldInPast'],
    reason: 'error class: callers read its code, drafts.test.ts asserts the class',
  },
  {
    file: 'packages/core/src/order/staff-hold.ts',
    names: ['OrderNotHoldable'],
    reason: 'error class: callers read its code, staff-hold.test.ts asserts the class',
  },
  {
    file: 'packages/api/src/services/ai/answer-table.ts',
    names: ['ANSWER_TABLE_LIMITS', 'TABLE_SHOWN'],
    reason: "the AI answer table's caps, exported for ai-answer-table.test.ts",
  },
  {
    file: 'packages/core/src/checkout/fields.ts',
    names: ['joinedName'],
    reason: 'the split-name rule for order and address names, exported for fields.test.ts',
  },
  {
    file: 'packages/core/src/discounts/combo.ts',
    names: ['comboSaving'],
    reason: "one combo's saving, behind the combo deal discount; exported for combo.test.ts",
  },
  {
    file: 'packages/core/src/discovery/boosts.ts',
    names: ['boostFlags', 'searchRank', 'comparePinned'],
    reason:
      'the boost/bury/pin order the search SQL applies, in TypeScript; exported for boosts.test.ts',
  },
  {
    file: 'packages/core/src/gift-cards/service.ts',
    names: ['usedUp'],
    reason: 'the gift card usage-limit rule; exported for usage-limit.test.ts',
  },
  {
    file: 'packages/core/src/marketing/browse-rules.ts',
    names: ['browseKeyPrefix', 'productIdFromBrowseKey'],
    reason: 'browse-abandonment run keys; exported for browse-rules.test.ts',
  },
  {
    file: 'packages/core/src/marketing/personal-code.ts',
    names: ['personalCodeFor'],
    reason: 'the personal discount code rule; exported for personal-code.test.ts',
  },
  {
    file: 'packages/core/src/markets/catalog-rules.ts',
    names: ['combineAdjustments'],
    reason: 'how a market and its catalog adjustments combine; exported for catalogs.test.ts',
  },
  {
    file: 'packages/core/src/online-store/web-vitals.ts',
    names: ['rateWebVital'],
    reason: 'the good / needs work / poor rating per Web Vital; exported for web-vitals.test.ts',
  },
  {
    file: 'packages/core/src/payments/fallback.ts',
    names: ['couldNotStart'],
    reason: 'which gateway errors fall back to the next gateway; exported for fallback.test.ts',
  },
  {
    file: 'packages/core/src/tax/draft-gst.ts',
    names: ['draftLineRate'],
    reason: "a draft order line's GST rate; exported for draft-gst.test.ts",
  },
  {
    file: 'packages/plugin-reviews/src/past-orders.ts',
    names: ['checkPastOrdersRange', 'staggeredDue'],
    reason: 'the past-orders request range and stagger rules; exported for past-orders.test.ts',
  },
  {
    file: 'packages/plugin-reviews/src/qr.ts',
    names: ['reviewPageUrl'],
    reason: 'the review QR link; exported for qr.test.ts',
  },
  {
    file: 'packages/plugin-reviews/src/questions.ts',
    names: ['QUESTIONS_PER_DAY'],
    reason: 'the daily question cap; exported for questions.test.ts',
  },
  {
    file: 'packages/plugin-reviews/src/widgets.ts',
    names: ['widgetQuery'],
    reason: "the reviews widgets' query rule; exported for widgets.test.ts",
  },
  {
    file: 'packages/plugin-shopify-import/src/settings-plan-segments.ts',
    names: ['segmentRules'],
    reason: 'a Shopify segment query as segment rules; exported for settings-plan.test.ts',
  },
  {
    file: 'packages/plugin-shopify-import/src/settings-plan-shipping.ts',
    names: ['zoneCoverage'],
    reason: 'Shopify zone to delivery coverage; exported for settings-plan.test.ts',
  },
  {
    file: 'packages/plugin-shopify-import/src/traffic.ts',
    names: ['parseTrafficRows', 'fetchTrafficDays', 'TRAFFIC_QUERY'],
    reason: "Shopify's traffic report as days; exported for traffic.test.ts",
  },
  {
    file: 'packages/plugin-shopify-import/src/status.ts',
    names: ['cachedCounts', 'activeRun'],
    reason:
      'the import status cache and running-run read behind the home card; exported for home-running.test.ts',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/price.ts',
    names: ['roundUpToTenRupees'],
    reason:
      'Delivery options engine (P1): pure helper used inside the engine and unit-tested on its own (delivery-options tests); no other module needs it',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/rule-checks.ts',
    names: ['twinKey', 'collectionTwins'],
    reason:
      'Delivery options Product rules page: the pure half of loadCollectionTwins, unit-tested on its own (rule-checks.test.ts); no other module needs it',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/routes.ts',
    names: ['normaliseCarrier', 'directCarrier', 'serviceSpeed'],
    reason:
      'Delivery options engine (P1): pure helper used inside the engine and unit-tested on its own (delivery-options tests); no other module needs it',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/quotes.ts',
    names: ['valueBucket', 'deliveryQuoteKey'],
    reason:
      'Delivery options engine (P1): pure helper used inside the engine and unit-tested on its own (delivery-options tests); no other module needs it',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/booking.ts',
    names: ['withParcelIds'],
    reason:
      'Delivery options engine (P1): pure half of saveParcelIds, unit-tested on its own (delivery-options tests); no other module needs it',
  },
  {
    file: 'packages/core/src/domains/origin.ts',
    names: ['checkoutOrigin'],
    reason:
      'pure branded-checkout-origin builder, unit-tested and paired with checkoutOriginFor (which callers use); the storefront resolves origins via checkoutOriginFor, not this (security audit D-01 phase B)',
  },
  {
    file: 'packages/core/src/inbox/widget.ts',
    names: ['WIDGET_ICONS', 'WIDGET_HORIZONTAL', 'WIDGET_VERTICAL', 'DEFAULT_INBOX_WIDGET'],
    reason:
      'the Inbox app embed schema the theme editor App embeds panel renders (coordinator, 2026-10-24); read once that panel lands',
  },
  {
    file: 'packages/core/src/inbox/connection.ts',
    names: ['EVENT_TYPES'],
    reason:
      'the browser side of Inbox realtime, used by the admin inbox (PR 4) and the widget (PR 5); unit-tested here',
  },
  {
    file: 'packages/core/src/inbox/realtime.ts',
    names: ['createInboxHub', 'sseFrame'],
    reason:
      'the hub and the SSE frame behind processInboxHub and inboxStreamResponse, exported for their unit tests',
  },
  {
    file: 'packages/core/src/inbox/events.ts',
    names: ['storeReplay'],
    reason: 'the admin stream replay behind replayForStore, exported for its unit test',
  },
  {
    file: 'packages/db/src/inbox-schema.ts',
    names: [
      'INBOX_CHANNELS',
      'INBOX_STATUSES',
      'INBOX_BLOCKED_REASONS',
      'INBOX_SENDERS',
      'INBOX_MESSAGE_KINDS',
      'INBOX_BLOCK_KINDS',
    ],
    reason:
      'Inbox contract (feat/inbox-core, 2026-10-24): read by the stream routes, the admin /inbox page and the storefront widget in Inbox PRs 2 to 5, which remove these entries',
  },
  {
    file: 'packages/core/src/inbox/constants.ts',
    names: [
      'CONVERSATION_STATUSES',
      'BLOCKED_REASONS',
      'MESSAGE_SENDERS',
      'MESSAGE_KINDS',
      'BLOCK_KINDS',
    ],
    reason:
      'Inbox contract (feat/inbox-core, 2026-10-24): read by the stream routes, the admin /inbox page and the storefront widget in Inbox PRs 2 to 5, which remove these entries',
  },
  {
    file: 'packages/core/src/inbox/rules.ts',
    names: ['linkCount'],
    reason:
      'Inbox contract (feat/inbox-core, 2026-10-24): read by the stream routes, the admin /inbox page and the storefront widget in Inbox PRs 2 to 5, which remove these entries',
  },
  {
    file: 'packages/core/src/inbox/settings.ts',
    names: [
      'InboxDayHoursSchema',
      'DEFAULT_INBOX_HOURS',
      'INBOX_AVAILABILITY',
      'InboxSettingsSchema',
      'DEFAULT_INBOX_SETTINGS',
      'zonedWeekMinute',
    ],
    reason:
      'Inbox contract (feat/inbox-core, 2026-10-24): read by the stream routes, the admin /inbox page and the storefront widget in Inbox PRs 2 to 5, which remove these entries',
  },
  {
    file: 'packages/core/src/inbox/shopper.ts',
    names: ['ShopperSendSchema', 'customerConversations'],
    reason:
      'Inbox contract (feat/inbox-core, 2026-10-24): read by the stream routes, the admin /inbox page and the storefront widget in Inbox PRs 2 to 5, which remove these entries',
  },
  {
    file: 'packages/core/src/pixels/hash.ts',
    names: ['sha256'],
    reason: 'the hash behind hashUserData; exported for its unit test',
  },
  {
    file: 'packages/core/src/pixels/match.ts',
    names: [
      'normaliseEmail',
      'normaliseMetaPhone',
      'normaliseName',
      'normaliseCity',
      'normaliseState',
      'normalisePin',
      'normaliseCountry',
    ],
    reason:
      'the Meta normalisers behind normaliseCustomerFacts (server hashUserData and the browser pixel); exported for their unit tests',
  },
  {
    file: 'packages/core/src/pixels/collect.ts',
    names: ['withdrawCartMarketingConsent'],
    reason: 'the withdraw half of syncCartMarketingConsent (checkout); exported for its unit test',
  },
  {
    file: 'packages/core/src/pixels/meta.ts',
    names: ['META_GRAPH'],
    reason:
      'the Graph base URL and error classifier behind sendMetaEvents; exported for their unit tests',
  },
  {
    file: 'packages/core/src/pixels/prune.ts',
    names: ['prunePixelData'],
    reason: 'the prune for one store, behind runPixelPruneJob; exported for its unit test',
  },
  {
    file: 'packages/core/src/pixels/send.ts',
    names: ['PixelRetryError'],
    reason: 'thrown so BullMQ retries a send job; exported for its unit test',
  },
  {
    file: 'packages/ui/src/globe/webgl/sprite-dots.ts',
    names: ['MAX_SPRITE_DOT_SAMPLES', 'spriteDotSpacing'],
    reason:
      'the sample cap and dot spacing behind pickSpriteDotSamples and spriteDotRadiusPx; exported for their unit test',
  },
  {
    file: 'packages/core/src/automations/engine/maintenance.ts',
    names: ['pruneAutomationRuns'],
    reason: 'the prune for one store, behind runAutomationPruneJob; exported for its unit test',
  },
  {
    file: 'packages/core/src/inventory/stock-events.ts',
    names: ['stockCrossings'],
    reason: 'the pure low/out crossing rule behind watchStockCrossings, exported for its unit test',
  },
  {
    file: 'packages/core/src/automations/actions/index.ts',
    names: ['builtinExecutors', 'missingBuiltinExecutors'],
    reason:
      'the executor list and its completeness check, exported for the catalogue-coverage test',
  },
  {
    file: 'packages/core/src/automations/conditions/evaluate.ts',
    names: ['readPath'],
    reason: 'the dotted-path reader behind the evaluator, exported for its unit test',
  },
  {
    file: 'packages/core/src/marketing/automation-cutover.ts',
    names: ['lockAutomationsEngineMode', 'cutoverStoreToEngine', 'verifyCutover'],
    reason:
      'the Growth cut-over steps, run by scripts/migrate-marketing-automations.ts (scripts are not scanned)',
  },
  {
    file: 'packages/core/src/marketing/automation-engine-map.ts',
    names: ['ENGINE_SUBJECT', 'nodeIdsFor'],
    reason: 'pieces of the legacy-to-engine mapping, exported for its unit test',
  },
  {
    file: 'packages/core/src/marketing/growth-automations.ts',
    names: ['stepsFromDefinition', 'engineAutomationStats'],
    reason: 'the engine-to-Growth view helpers, exported for the cut-over and parity tests',
  },
  {
    file: 'packages/core/src/marketing/growth-engine.ts',
    names: ['SWEEP_TRIGGERS', 'isTransactionalNode'],
    reason: 'the sweep trigger list and the COD transactional rule, exported for their unit tests',
  },
  {
    file: 'packages/core/src/automations/catalogue.ts',
    names: ['FIELD_TYPES', 'isPluginPieceId', 'builtinTrigger', 'conditionFieldsFor'],
    reason:
      'Automations contract (feat/automations, 2026-10-23): read by the admin editor and the conditions/actions work built in parallel on this branch',
  },
  {
    file: 'packages/core/src/automations/definition.ts',
    names: ['RULE_OPERATORS', 'RULE_QUANTIFIERS', 'RuleGroupSchema'],
    reason:
      'Automations contract (feat/automations, 2026-10-23): read by the admin editor and the conditions/actions work built in parallel on this branch',
  },
  {
    file: 'packages/core/src/automations/merge-tags.ts',
    names: ['readPath', 'mergeTagsIn'],
    reason:
      'Automations contract (feat/automations, 2026-10-23): read by the admin editor and the conditions/actions work built in parallel on this branch',
  },
  {
    file: 'packages/core/src/automations/types.ts',
    names: [
      'WORKFLOW_STATUSES',
      'WORKFLOW_ORIGINS',
      'BUILTIN_SUBJECT_TYPES',
      'STEP_RUN_STATUSES',
      'ACTION_RISKS',
      'TRIGGER_SOURCES',
      'RUN_REASONS',
      'STEP_RUN_RETENTION_DAYS',
    ],
    reason:
      'Automations contract (feat/automations, 2026-10-23): read by the admin editor and the conditions/actions work built in parallel on this branch',
  },
  {
    file: 'packages/core/src/automations/engine/trigger.ts',
    names: ['eventForOutbox'],
    reason: 'the outbox row to automation event rule, exported for its unit test',
  },
  {
    file: 'packages/core/src/automations/registry.ts',
    names: ['resetActionExecutorsForTest'],
    reason: 'lets engine tests install mock executors',
  },
  {
    file: 'packages/core/src/platform-apps/meta-callbacks.ts',
    names: ['whatsappEventUpdate'],
    reason:
      'one WhatsApp webhook change to an account update, behind handleMetaWebhook; exported for its unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/app-install.ts',
    names: ['signInstallState'],
    reason: 'the signed state inside shopifyInstallUrl; exported so the callback test can sign one',
  },
  {
    file: 'packages/api/src/services/order-actions.service.ts',
    names: ['orderActionGroups'],
    reason:
      'the pure who-sees-which-order-action rule behind apps.orderActions, exported for its unit test',
  },
  {
    file: 'packages/api/src/services/ai/query-writer.ts',
    names: ['writeValidQuery'],
    reason:
      'the write-parse-retry loop behind refineQuery, exported for its unit test (no AI call)',
  },
  {
    file: 'packages/core/src/analytics-query/controls.ts',
    names: ['setShow', 'queryDay'],
    reason:
      'the metric-order rule behind toggleMetric and the day a query covers, exported for their unit tests',
  },
  {
    file: 'packages/core/src/analytics-query/period.ts',
    names: ['periodDays'],
    reason: 'the days a DURING period spans, exported for its unit test',
  },
  {
    file: 'packages/core/src/analytics-query/reference.ts',
    names: ['QUERY_EXAMPLES'],
    reason: 'the worked examples inside the language reference, exported so a test parses each one',
  },
  {
    file: 'packages/core/src/catalog/stock-state.ts',
    names: ['STOCK_FILTER_PARAM', 'stockFilterState'],
    reason:
      'the state ↔ `?stock=` spelling map that STOCK_FILTERS must cover, exported for its unit test',
  },
  {
    file: 'packages/blocks/src/components/product-variant-picker.tsx',
    names: ['swatchImages', 'swatchFile'],
    reason:
      'the swatch-or-pill rule and the sized file a swatch draws, behind the variant picker, exported for their unit tests',
  },
  {
    file: 'packages/core/src/theme-import/product-fields.ts',
    names: ['productDisplayFields'],
    reason: 'the pure shaping behind loadProductPageExtras, exported for its unit test (no DB)',
  },
  {
    file: 'packages/plugin-shopify-import/src/write-products.ts',
    names: ['preorderFrom'],
    reason:
      'the inventory-policy to pre-order rule behind the product write, exported for its unit test',
  },
  {
    file: 'packages/db/src/storefront-cache.ts',
    names: [
      'STOREFRONT_CACHE_CHANNEL',
      'STOREFRONT_CACHE_TABLES',
      'STOREFRONT_CACHE_SOFT_TABLES',
      'STOREFRONT_CACHE_EXEMPT',
      'parseStorefrontCachePayload',
    ],
    reason:
      'the cache trigger classification and payload format, read by its test (the ratchet that makes every new store table pick a side)',
  },
  {
    file: 'packages/core/src/member-account/profile.ts',
    names: ['normaliseMemberPhone'],
    reason: 'the E.164 rule behind MemberProfileInputSchema, exported for its unit test',
  },
  {
    file: 'packages/core/src/member-account/email-change.ts',
    names: ['maskEmail'],
    reason: 'the masking rule behind the email-changed notice, exported for its unit test',
  },
  {
    file: 'packages/core/src/member-account/sign-ins.ts',
    names: ['maskIp', 'signInMethod'],
    reason:
      'the IP masking and method rules behind recordMemberSignIn, exported for their unit test',
  },
  {
    file: 'packages/core/src/inventory/landed-cost.ts',
    names: ['allocate'],
    reason: 'the largest-remainder split behind computeLandedCosts, exported for its unit test',
  },
  {
    file: 'packages/core/src/payments/charges.ts',
    names: ['merchantFee'],
    reason: 'the shopper-paid-fee split behind recordPaymentCharges, exported for its unit test',
  },
  {
    file: 'packages/db/src/market-schema.ts',
    names: ['EXCHANGE_RATE_SOURCES', 'TRANSLATABLE_RESOURCES'],
    reason: 'Markets schema (0177); the storefront translations import them next',
  },
  {
    file: 'packages/core/src/markets/rates.ts',
    names: ['parseEcbDaily', 'rupeeRates', 'latestRupeeRates'],
    reason:
      'Markets M1a: rates.test.ts reads the ECB file rules; the storefront reads market pricing next (M1b)',
  },
  {
    file: 'packages/db/src/finance-schema.ts',
    names: ['MONTHLY_EXPENSE_CATEGORIES'],
    reason: 'the table check list, exported so core monthly-expenses.test.ts checks it matches',
  },
  {
    file: 'packages/core/src/inventory/schemas.ts',
    names: ['FxRateSchema'],
    reason: 'the exchange-rate rule inside the purchase schemas, exported for its unit test',
  },
  {
    file: 'packages/db/src/purchasing-schema.ts',
    names: ['INBOUND_SHIPMENT_STATUS_VALUES', 'PURCHASE_CHARGE_KIND_VALUES', 'SPLIT_METHOD_VALUES'],
    reason: 'the column enums; landed-cost.test.ts checks core keeps the same lists',
  },
  {
    file: 'packages/core/src/theme-import/bundle.ts',
    names: ['nonceThemeScripts'],
    reason:
      'the source rewrite behind buildThemeBundle (nonces only on the theme own scripts, security audit 2026-10-06), exported for its unit test',
  },
  {
    file: 'packages/core/src/theme-import/engine.ts',
    names: ['LIQUID_LIMITS'],
    reason: 'the render budgets renderBounded applies, exported so security.test.ts can pin them',
  },
  {
    file: 'packages/core/src/theme-import/import-media.ts',
    names: ['THEME_MEDIA_LIMITS', 'liveVideosIn'],
    reason:
      'the download budget and live-page reader behind importShopifyTheme (security audit 2026-10-06), exported for their unit tests',
  },
  {
    file: 'packages/core/src/theme-import/filter-values.ts',
    names: ['shopifyMoney'],
    reason: 'Shopify money formats behind the money filter, exported for its unit test',
  },
  {
    file: 'packages/core/src/theme-import/import.ts',
    names: ['cleanShopifyHost'],
    reason: 'thrown and used by importShopifyTheme, exported for its tests',
  },
  {
    file: 'packages/core/src/theme-import/settings-values.ts',
    names: ['liquidSettingValue'],
    reason: 'one setting of liquidSettings, exported for its unit test',
  },
  {
    file: 'packages/core/src/theme-import/theme-settings.ts',
    names: ['cleanThemeSetting'],
    reason:
      'one setting of cleanThemeSettings (the Theme settings save), exported for its unit test',
  },
  {
    file: 'packages/core/src/theme-import/render.ts',
    names: ['headFavicon'],
    reason: "the favicon read behind renderLiquidLayout's `favicon`, exported for its unit test",
  },
  {
    file: 'packages/core/src/theme-import/schema.ts',
    names: ['stripJsonComments'],
    reason: 'the comment stripper behind parseThemeJson, exported for its unit test',
  },
  {
    file: 'packages/shipping/src/pincode.ts',
    names: ['buildPincodeDirectory'],
    reason:
      'used by scripts/build-pincode-directory.ts (builds the PIN code data file); scripts/ is outside this sweep',
  },
  {
    file: 'packages/core/src/returns/request-rules.ts',
    names: ['ReturnRuleRefused', 'needsUnboxingVideo', 'lineAftercareRules'],
    reason:
      'for the storefront "Return or claim" page and the admin rules screen, built next (22 Dec)',
  },
  {
    file: 'packages/core/src/returns/resolve.ts',
    names: ['suggestedRefundPaise'],
    reason: 'exported for its unit tests; the API reads suggestedRefund (amount and fee)',
  },
  {
    file: 'packages/core/src/secret-rotation.ts',
    names: ['rotateStoreSecrets'],
    reason:
      'used by scripts/rotate-secrets.ts (bun run rotate-secrets); scripts/ is outside this sweep',
  },
  {
    file: 'packages/core/src/store-data/export.ts',
    names: ['ENCRYPTED_PLACEHOLDER', 'REDACTED_PLACEHOLDER', 'redactRow'],
    reason: 'redaction rule behind buildStoreExport, exported for its unit test',
  },
  {
    file: 'packages/core/src/store-data/service.ts',
    names: ['purgeExpiredExports'],
    reason: 'run by runStoreExport after each build, exported for its unit test',
  },
  {
    file: 'packages/queue/src/fair.ts',
    names: ['fairnessKey', 'storeSlots'],
    reason: 'the slot store behind fairProcessor, exported for its unit test',
  },
  {
    file: 'packages/core/src/media/service.ts',
    names: ['DEFAULT_STORAGE_QUOTA_BYTES', 'storageUsageBytes', 'checkStorageQuota'],
    reason:
      'storage quota hook from #182, not enforced yet; kept for a Settings > Files usage page',
  },
  {
    file: 'packages/plugin-shopify-import/src/bulk.ts',
    names: ['BulkUnavailableError'],
    reason:
      'from #180; thrown in this file only, no importer checks for it yet — investigate before removing',
  },
  {
    file: 'packages/core/src/accounts/addresses.ts',
    names: ['MAX_ADDRESSES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/accounts/auth.ts',
    names: ['CUSTOMER_SESSION_TTL_MS', 'hashSessionToken'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/confirm.ts',
    names: ['gatewayPaidTooLittle'],
    reason: 'exported for its unit test (amount-check.test.ts); used inside applyPaymentStatus',
  },
  {
    file: 'packages/core/src/apps/settings.ts',
    names: ['AppsSettingsSchema', 'defaultAppsSettings'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/blog/schemas.ts',
    names: ['ArticleStatusSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/blog/service.ts',
    names: ['uniqueBlogHandle', 'uniqueArticleHandle', 'ensureDefaultBlog', 'resolvePublication'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/blog/text.ts',
    names: ['isArticleVisible'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/cart/abandoned.ts',
    names: [
      'RECOVERY_TTL_MS',
      'getAbandonedCart',
      'recoveryToken',
      'recoveryPath',
      'cartsAwaitingRecovery',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/catalog/products.ts',
    names: ['setOptionsAndVariants', 'setOnHand', 'adjustInventory'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/catalog/schemas.ts',
    names: [
      'VariantInputSchema',
      'OptionInputSchema',
      'PreorderPaymentModeSchema',
      'ProductFieldsSchema',
      'InventoryReasonSchema',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/collections/rules.ts',
    names: ['matchesCollectionCondition'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/collections/schemas.ts',
    names: [
      'CollectionKindSchema',
      'CollectionStatusSchema',
      'CollectionSortSchema',
      'CollectionConditionSchema',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/collections/service.ts',
    names: ['uniqueCollectionHandle', 'ruleProducts', 'syncAutomaticCollection'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/discounts/resolve.ts',
    names: ['loadDiscountCart', 'findDiscountByCode', 'listAutomaticDiscounts'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/discounts/schemas.ts',
    names: [
      'DiscountKindSchema',
      'DiscountMethodSchema',
      'DiscountAppliesToSchema',
      'DiscountStatusSchema',
      'DiscountCodeSchema',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/domains/dev-provider.ts',
    names: ['DEV_SSL_ISSUE_MS'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/domains/records.ts',
    names: ['relativeName'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/domains/routes.ts',
    names: ['ROUTE_RETRY_MS'],
    reason: 'the route retry window behind needsRouteRequest, exported for its unit tests',
  },
  {
    file: 'packages/core/src/domains/certificate-retry.ts',
    names: ['checkCertificate', 'RETRY_REQUEST_GAP_MS'],
    reason:
      'the per-host check and the retry gap behind the sweep and the merchant button, exported for their unit tests',
  },
  {
    file: 'packages/core/src/domains/certificate.ts',
    names: ['DAY', 'CERT_RETRY_WINDOW_MS'],
    reason: 'the schedule constants behind certCheckDue, exported for its unit tests',
  },
  {
    file: 'packages/core/src/domains/service.ts',
    names: ['DOMAIN_PROVIDERS'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/gift-cards/service.ts',
    names: [
      'hashGiftCardCode',
      'issueGiftCardsForOrder',
      'undeliveredGiftCards',
      'giftCardPaymentsFor',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/inventory/schemas.ts',
    names: ['PurchaseOrderLineInputSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/inventory/stock.ts',
    names: ['deltaToReach', 'stockState'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/marketing/attribution.ts',
    names: ['ATTRIBUTION_WINDOW_DAYS', 'hostOf', 'classifyChannel'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/marketing/automation-steps.ts',
    names: ['AutomationStepSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/marketing/campaigns.ts',
    names: ['CAMPAIGN_BATCH_SIZE'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/marketing/email.ts',
    names: ['EmailBlockSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/marketing/email-design.ts',
    names: ['decodeEntities', 'hasUnsubscribeTag'],
    reason: 'exported for its unit test (email-design.test.ts)',
  },
  {
    file: 'packages/core/src/marketing/send.ts',
    names: ['withUtm'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/media/service.ts',
    names: ['productGallery'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/media/settings.ts',
    names: [
      'StorageMigrationSchema',
      'defaultStorageSettings',
      'encryptStorageSettings',
      'maskStorageSettings',
      'builtInStorageRegistry',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/metaobjects/schemas.ts',
    names: [
      'FIELD_TYPES',
      'FieldTypeSchema',
      'REFERENCE_TYPES',
      'KeySchema',
      'FieldValidationsSchema',
      'FieldDefinitionSchema',
      'MetaobjectStatusSchema',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/metaobjects/field-changes.ts',
    names: ['fieldChangeProblems'],
    reason: 'the pure rule behind storedFieldProblems (same file), exported for its unit test',
  },
  {
    file: 'packages/core/src/metaobjects/storefront.ts',
    names: ['metafieldsFor'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/metaobjects/validate.ts',
    names: ['isEmptyValue'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/navigation/items.ts',
    names: ['MENU_MAX_ITEMS', 'NavigationItemSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/navigation/settings.ts',
    names: ['defaultNavigationSettings'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/notifications/enqueue.ts',
    names: ['notificationJobId'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/notifications/settings.ts',
    names: [
      'defaultNotificationSettings',
      'encryptNotificationSettings',
      'maskNotificationSettings',
      'builtInNotificationRegistry',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/order/drafts.ts',
    names: ['DraftLineSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/order/fulfil.ts',
    names: ['NothingToFulfil', 'FulfilTooMany', 'OrderNotFulfillable'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/order/place-order.ts',
    names: ['placeOrder'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/order/status.ts',
    names: ['OrderStatusLocked'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/attempts.ts',
    names: ['attemptKey'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/expiry.ts',
    names: ['EXPIRED_NOTE', 'expiredUnpaidOrders', 'expireUnpaidOrder'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/gateway-double.test-util.ts',
    names: ['GatewayDouble'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/checkout-drafts.ts',
    names: ['CHECKOUT_DRAFTS_DEFAULT'],
    reason:
      'used in the module and asserted by checkout-drafts.test.ts; the admin mirrors it (UNPAID_AS_DRAFTS_DEFAULT)',
  },
  {
    file: 'packages/core/src/payments/confirm.ts',
    names: ['LATE_CAPTURE_NOTE'],
    reason: 'used in the module and asserted by order/checkout-draft.test.ts',
  },
  {
    file: 'packages/core/src/order/checkout-draft.ts',
    names: ['shopperPaidNote'],
    reason: 'used in the module and asserted by checkout-draft.test.ts',
  },
  {
    file: 'packages/core/src/order/duplicate-checkout.ts',
    names: ['findRecentDuplicateCheckout', 'recentUnpaidCheckouts'],
    reason:
      'unit-tested directly; findRecentDuplicateCheckout is the helper the unpaid-checkouts-as-drafts design (#1293) points at drafts',
  },
  {
    file: 'packages/core/src/payments/manual-followup.ts',
    names: [
      'REMINDER_EVERY_HOURS',
      'CANCEL_NOTICE_HOURS',
      'cancelNoticeHours',
      'PaymentNotPending',
      'CANCEL_NOTICE_NOTE',
      'MANUAL_CANCELLED_NOTE',
      'nextManualStep',
      'sendUnpaidCancelNotice',
      'cancelUnpaidManualOrder',
      'manualFollowUpCandidates',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/payments/settings.ts',
    names: ['maskPaymentSettings', 'builtInPaymentRegistry'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/permissions/service.ts',
    names: ['writePermissions'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/plugins/events.ts',
    names: ['appEventJobId'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/preorder/balance-link.ts',
    names: ['BALANCE_LINK_TTL_MS', 'ORDER_LINK_TTL_MS', 'balanceToken', 'balancePath'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/preorder/balance-schedule.ts',
    names: [
      'nextBalanceStep',
      'BALANCE_CANCELLED_NOTE',
      'BALANCE_REFUND_BY_HAND_NOTE',
      'balanceCandidates',
      'sendBalanceReminder',
      'expireUnpaidBalance',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/preorder/balance.ts',
    names: ['BALANCE_REQUESTED_NOTE', 'openBalanceAttempt'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/providers/payment.ts',
    names: ['FakePaymentProvider'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/settings/secrets.ts',
    names: ['SECRET_KEY'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shipping/ndr.ts',
    names: ['listNdrShipments', 'raiseNdr'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shipping/pickup.ts',
    names: ['PickupNotSupported', 'listPickups'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shipping/rates-service.ts',
    names: ['storeFreeShippingThreshold', 'cartWeightGrams'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shipping/settings.ts',
    names: [
      'ShippingPolicySchema',
      'CourierRuleSchema',
      'defaultCourierRule',
      'defaultShippingSettings',
      'encryptShippingSettings',
      'maskShippingSettings',
      'builtInShippingRegistry',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shipping/shipments.ts',
    names: ['OPEN_SHIPMENT_STATUSES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/fonts.ts',
    names: ['fontVariable'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/library.ts',
    names: ['presetThemeName'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/preview-token.ts',
    names: ['THEME_PREVIEW_TTL_SECONDS'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/schema.ts',
    names: ['ColorSchemeSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/vars.ts',
    names: ['themeToCssVars'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/cod-rto/settings.ts',
    names: ['codPrepaidDuePaise'],
    reason:
      'COD & RTO partial prepaid: the rule is saved and unit-tested; checkout calls it once split COD payments exist (handoff 2026-10-25-cod-rto-app)',
  },
  {
    file: 'packages/db/src/auth-schema.ts',
    names: ['verification'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/schema.ts',
    names: ['PAYMENT_STATUSES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/metafield-schema.ts',
    names: ['METAFIELD_TYPES'],
    reason:
      'no external importer today — investigate before removing (moved from schema.ts in 0177)',
  },
  {
    file: 'packages/core/src/theme-import/srcset.ts',
    names: ['honestSrcset'],
    reason: 'one srcset made honest; exported for srcset.test.ts, engine uses honestSrcsets',
  },
  {
    file: 'packages/db/src/seed-back-in-stock.ts',
    names: ['seedWaimersBackInStock', 'seedBackInStock'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/seed-demo-collections.ts',
    names: ['seedDemoCollections'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/seed-navigation.ts',
    names: ['seedNavigation'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/seed-shipping-rates.ts',
    names: ['seedShippingRates'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/seed.ts',
    names: ['seedDev'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/editor/src/nodes/collapsible-nodes.ts',
    names: [
      '$createCollapsibleContainerNode',
      '$createCollapsibleTitleNode',
      '$createCollapsibleContentNode',
      '$isCollapsibleContainerNode',
      '$isCollapsibleTitleNode',
      '$isCollapsibleContentNode',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/editor/src/nodes/image-node.tsx',
    names: ['$createImageNode', '$isImageNode'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/editor/src/nodes/youtube-node.tsx',
    names: ['$createYouTubeNode'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/gstr1.ts',
    names: ['B2CL_THRESHOLD_PAISE', 'documentsIssued'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/numbering.ts',
    names: ['formatDocumentNumber', 'widestDocumentNumber'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/series.ts',
    names: ['widestSeriesNumber'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/settings.ts',
    names: ['PAPER_SIZES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/snapshot.ts',
    names: [
      'NUMBERED_KINDS',
      'isNumberedKind',
      'PlaceSchema',
      'PartySchema',
      'DocumentLineSchema',
      'TaxRowSchema',
      'HsnRowSchema',
      'DocumentTotalsSchema',
      'ExportSupplySchema',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/invoices/src/words.ts',
    names: ['indianNumberInWords'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/notifications-whatsapp/src/whatsapp.ts',
    names: ['buildTemplatePayload', 'approvedTemplates'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/payments-razorpay/src/razorpay.ts',
    names: ['buildOrderNotes', 'buildReceipt', 'buildDisplayConfig', 'buildMethodDisplayConfig'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/payments-razorpay/src/upi-qr.ts',
    names: ['buildQrNotes', 'qrCloseBy', 'upiIntentOf'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-back-in-stock/src/notify.ts',
    names: ['chunk', 'pendingSignupsFor'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-back-in-stock/src/plugin.ts',
    names: ['backInStockPlugin'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-back-in-stock/src/quota.ts',
    names: ['currentPeriod', 'usageThisMonth', 'freeQuotaFor'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-back-in-stock/src/settings.ts',
    names: ['parseBackInStockStoreSettings'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-emi/src/plugin.ts',
    names: ['emiPlugin'],
    reason: 'imported only by the root commerce.config.ts, like backInStockPlugin',
  },
  {
    file: 'packages/plugin-affiliates/src/plugin.ts',
    names: ['affiliatesPlugin'],
    reason: 'imported only by the root commerce.config.ts, like formsPlugin',
  },
  {
    file: 'packages/plugin-affiliates/src/secrets.ts',
    names: ['AFFILIATE_CIPHER_COLUMNS', 'refreshAffiliatePhoneIndexes'],
    reason: 'imported only by scripts/rotate-secrets.ts (scripts are not counted as importers)',
  },
  {
    file: 'packages/plugin-forms/src/plugin.ts',
    names: ['formsPlugin'],
    reason: 'imported only by the root commerce.config.ts, like emiPlugin',
  },
  {
    file: 'packages/core/src/catalog/search-text.ts',
    names: ['maxEdits', 'editDistance', 'correctTerm', 'synonymsOf'],
    reason: 'test-only: the steps of planSearch, tested one by one in search-text.test.ts',
  },
  {
    file: 'packages/plugin-shopify-import/src/write-customers.ts',
    names: ['contactPhoneOf'],
    reason: 'test-only: the contact phone fallback (#810), tested in contact-phone.test.ts',
  },
  {
    file: 'packages/plugin-search/src/plugin.ts',
    names: ['searchPlugin'],
    reason: 'imported only by the root commerce.config.ts, like formsPlugin',
  },
  {
    file: 'packages/plugin-reviews/src/plugin.ts',
    names: ['reviewsPlugin'],
    reason: 'imported only by the root commerce.config.ts, like formsPlugin',
  },
  {
    file: 'packages/plugin-reviews/src/judgeme.ts',
    names: [
      'parseJudgemeCsv',
      'matchJudgemeRows',
      'curationOf',
      'matchRow',
      'countJudgemeRows',
      'importedStatus',
      'rowsToImport',
    ],
    reason: 'the pure CSV reader and the matcher, used inside this file and tested directly',
  },
  {
    file: 'packages/core/src/theme-import/data.ts',
    names: ['withReviewMetafields'],
    reason: 'the pure metafield merge, used inside this file and tested directly',
  },
  {
    file: 'packages/core/src/theme-import/related.ts',
    names: ['rankRelated'],
    reason: 'the pure ranking, used inside this file and tested directly',
  },
  {
    file: 'packages/plugin-gst-invoices/src/edit-invoice.ts',
    names: ['gstr1DueDate'],
    reason: 'the edit lock rule and due date, pure and tested directly by edit-lock.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/invoice-date.ts',
    names: ['invoiceDateRange'],
    reason: 'the series-order date rule, pure and tested directly by invoice-date.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/restore-invoice.ts',
    names: ['restoreLockOf'],
    reason: 'the undo-cancel rule, pure and tested directly by invoice-date.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/credit-notes.ts',
    names: ['issueCreditNote'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-gst-invoices/src/order-states.ts',
    names: ['invoiceStates'],
    reason: 'test-only: the invoiced / invoice-pdf rules per order, tested in order-states.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/email-documents.ts',
    names: ['emailedNote'],
    reason: 'test-only: the timeline line after an invoice email, tested in order-states.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/queue-status.ts',
    names: ['nextReset', 'queueStatus'],
    reason:
      'test-only: the Queue status rules and the numbering reset day, tested in queue-status.test.ts',
  },
  {
    file: 'packages/plugin-gst-invoices/src/queue.ts',
    names: ['B2C_DETAIL_THRESHOLD_PAISE', 'checkRule46'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/connection.ts',
    names: ['maskToken'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/csv-orders.ts',
    names: ['shopifyDate'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/csv-products.ts',
    names: ['readHsn'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/api-files.ts',
    names: ['mapFile'],
    reason: 'Shopify file → our file shape (best mp4 pick), exported for its unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/field-values.ts',
    names: ['shopifyRichText', 'parseShopifyValue'],
    reason: 'Shopify field value readers, exported for their unit tests',
  },
  {
    file: 'packages/plugin-shopify-import/src/service.ts',
    names: ['csvKey'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/shopify-api.ts',
    names: ['mapVariant', 'mapProduct'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/write-orders.ts',
    names: ['PLACEHOLDER_HANDLE'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-shopify-import/src/shopify-api.ts',
    names: ['productStatus'],
    reason: 'the Online Store visibility rule behind product status, exported for its unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/write-customers.ts',
    names: ['writeCustomer'],
    reason:
      'one-record writer the batched writer falls back to; exported for the fallback unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/issue-groups.ts',
    names: ['causeOf'],
    reason: 'classifies one problem; exported for its unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/status.ts',
    names: ['shopifyCounts', 'importStatus'],
    reason:
      'the two halves of remainingStatus (Shopify counts, then the numbers); exported for their unit tests',
  },
  {
    file: 'packages/queue/src/visitors.ts',
    names: ['LIVE_MINUTES', 'EMPTY_LIVE_VISITORS', 'visitorsKey', 'visitorsDayKey'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/shipping/src/delivery-date.ts',
    names: [
      'isCivilDate',
      'isoWeekday',
      'isWorkingDay',
      'nextWorkingDay',
      'addWorkingDays',
      'isValidTimeZone',
      'buildTrack',
    ],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/ui/src/components/global/mode-toggle/index.tsx',
    names: ['ModeToggle'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/shopper-login/identities.ts',
    names: ['decideLink'],
    reason:
      'the pure linking rule behind resolveShopperIdentity, exported so tokens.test.ts pins verified vs unverified email without a database',
  },
  {
    file: 'packages/core/src/shopper-login/providers.ts',
    names: ['appleClientSecret', 'identityFromUserInfo'],
    reason:
      'pure pieces of finishSignIn, exported so tokens.test.ts checks the Apple JWT and profile mapping without calling a provider',
  },
  {
    file: 'packages/core/src/shopper-login/credentials.ts',
    names: ['loginAppFrom'],
    reason: 'pure field-to-app builder behind loadOwnLoginApps, tested directly in tokens.test.ts',
  },
  {
    file: 'packages/core/src/shopper-login/truecaller.ts',
    names: ['truecallerNonce', 'isTruecallerEndpoint', 'mobileFromProfile'],
    reason:
      'pure pieces of startTruecaller/completeTruecaller (signed nonce, SSRF guard, number parsing), tested directly in tokens.test.ts',
  },
  {
    file: 'packages/core/src/privacy/requests.ts',
    names: ['requestMatchesCustomer'],
    reason:
      'pure rule behind requestAnsweredFor (security audit 2026-09), exported for its unit test',
  },
  {
    file: 'packages/core/src/returns/resolve.ts',
    names: ['storeCreditCapPaise'],
    reason:
      'pure cap behind storeCreditReturn (security audit 2026-09), exported for its unit test',
  },
  {
    file: 'packages/core/src/shopper-login/identities.ts',
    names: ['connectDecision'],
    reason: 'pure rule behind planConnect (security audit 2026-09), exported for its unit test',
  },
  {
    file: 'packages/api/src/services/growth-outcomes.service.ts',
    names: ['isEarned', 'outcomeTotals'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/auth/src/merchant.ts',
    names: ['validateMerchantUserInfo'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/catalog/bulk-edit-schemas.ts',
    names: ['BulkEditProductPatchSchema', 'BulkEditVariantPatchSchema', 'BulkEditRowSchema'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/order/profit-service.ts',
    names: ['ShipmentNotFound'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/redirects/csv.ts',
    names: ['REDIRECT_CSV_HEADERS'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/redirects/csv.ts',
    names: ['REDIRECT_CSV_MAX_ROWS'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/redirects/handle-change.ts',
    names: ['renameMenuTargets'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/returns/service.ts',
    names: ['sellingLocation'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/returns/service.ts',
    names: ['returnPickupLocation'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/secret-rotation.ts',
    names: ['rotateAppSettings'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/theme-import/import.ts',
    names: ['importedPages'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/theme-import/page-context.ts',
    names: ['resourceHandle'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/core/src/theme-import/report.ts',
    names: ['IMPORTED_TEMPLATES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/theme/versions.ts',
    names: ['VERSIONS_KEPT'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/db/src/auth-schema.ts',
    names: ['memberSignIn'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/schema.ts',
    names: ['FULFILLMENT_ORDER_STATUSES'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/db/src/theme-schema.ts',
    names: ['THEME_TEMPLATE_KINDS'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/invoices/src/gstr3b-pdf/gstr3b-pdf.tsx',
    names: ['Gstr3bPdf'],
    reason: 'rendered through gstr3bElement; the default export follows the component rule',
  },
  {
    file: 'packages/invoices/src/purchase-order/purchase-order-pdf.tsx',
    names: ['PurchaseOrderPdf'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-growthbook/src/plugin.ts',
    names: ['growthbookPlugin'],
    reason: 'listed in the root commerce.config.ts, which this sweep does not scan',
  },
  {
    file: 'packages/plugin-gst-invoices/src/queue.ts',
    names: ['enqueueOrder'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/plugin-chatwoot/src/plugin.ts',
    names: ['chatwootPlugin'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/plugin-chatwoot/src/plugin.ts',
    names: ['syncCustomerToChatwoot'],
    reason: 'exported for its unit test; no other importer today',
  },
  {
    file: 'packages/plugin-umami/src/plugin.ts',
    names: ['umamiPlugin'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/ui/src/icons-more.tsx',
    names: ['SidebarToggleIcon', 'Highlighter'],
    reason: 'no external importer today — investigate before removing',
  },
  {
    file: 'packages/core/src/sales-channels/connect.ts',
    names: ['signChannelState'],
    reason: 'the signed OAuth state behind the channel connect flow, exported for sync.test.ts',
  },
  {
    file: 'packages/core/src/shipping/courier-rates.ts',
    names: ['rateOptionLabel'],
    reason: 'the label rule behind the courier rate options, exported for its unit test',
  },
  {
    file: 'packages/core/src/theme-code/check.ts',
    names: ['checkCss', 'checkLiquid'],
    reason: 'the per-language checks behind codeProblems, exported for check.test.ts',
  },
  {
    file: 'packages/core/src/theme-code/files.ts',
    names: ['codeProblems'],
    reason: 'the save-time check behind the theme code editor, exported for check.test.ts',
  },
  {
    file: 'packages/ui/src/globe/webgl/border-dash.ts',
    names: ['DASH_DUTY_CYCLE', 'isDashVisible'],
    reason: 'the dash pattern the border shader draws, exported for its unit test',
  },
  {
    file: 'packages/ui/src/globe/webgl/border-points.ts',
    names: ['encodeBorderPoints'],
    reason: 'the border vertex packing, exported for its unit test',
  },
  {
    file: 'packages/ui/src/globe/webgl/dot-layout.ts',
    names: ['TARGET_ROW_SPACING_CSS_PX'],
    reason: 'the dot grid spacing, exported for its unit test',
  },
  {
    file: 'packages/core/src/billing/apps.ts',
    names: ['canUseApp'],
    reason: 'no external importer today — billing API not wired into the admin yet',
  },
  {
    file: 'packages/core/src/billing/credits-service.ts',
    names: ['listAiTopups'],
    reason: 'no external importer today — billing API not wired into the admin yet',
  },
  {
    file: 'packages/core/src/billing/service.ts',
    names: ['orderAllowance'],
    reason: 'no external importer today — billing API not wired into the admin yet',
  },
  {
    file: 'packages/core/src/order/test-orders.ts',
    names: ['countTestOrders'],
    reason: 'test order purge helpers, exported for their unit and database tests',
  },
  {
    file: 'packages/core/src/theme-import/related.ts',
    names: ['DISCOVERY_NAMESPACE'],
    reason: 'the Search & Discovery metafield namespace, exported for its unit test',
  },
  {
    file: 'packages/plugin-shopify-import/src/storefront-filters.ts',
    names: ['filterKeysFromHtml'],
    reason: 'the filter-key parser behind storefrontFilterKeys, exported for its unit test',
  },
  {
    file: 'packages/blocks/src/components/product-variant-picker.tsx',
    names: ['valueUnavailable'],
    reason:
      'the crossed-out value rule behind ProductVariantPicker, exported for preorder-per-variant.test.tsx',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/health.ts',
    names: ['BREAKER_FAILURES', 'onBackup'],
    reason:
      'the circuit-breaker threshold and the backup rule behind recordCheckoutQuote, exported for health.test.ts',
  },
  {
    file: 'packages/core/src/shipping/delivery-options/quotes.ts',
    names: ['DELIVERY_QUOTE_FRESH_MS'],
    reason: 'how long a cached quote counts as fresh, exported for health.test.ts',
  },
  {
    file: 'packages/core/src/billing/fair-use.ts',
    names: ['overFairUse'],
    reason: 'the two-month visit rule behind runFairUseCheck, exported for its unit test',
  },
  {
    file: 'packages/core/src/billing/regional-prices.ts',
    names: ['REGIONAL_PRICING_LIVE', 'regionForCountry', 'regionalPrice'],
    reason:
      'owner-agreed prices outside India (2026-10-28), read once a non-Indian gateway can bill them; REGIONAL_PRICING_LIVE is the switch (only OWN_IT_PRICES is read today)',
  },
  {
    file: 'packages/core/src/billing/unlimited.ts',
    names: ['setStoreUnlimited'],
    reason:
      'used by scripts/platform-unlimited.ts (bun run platform:unlimited); scripts are not counted',
  },
  {
    file: 'packages/core/src/testing/usage-seed.ts',
    names: ['seedStore', 'seedPaidPeriod', 'seedOrders', 'ordersFrom', 'seedSalesStore'],
    reason: 'test seeds shared by the fee, usage-bill, fair-use and unlimited suites',
  },
  {
    file: 'packages/plugin-shopify-import/src/preorder-campaigns.ts',
    names: ['preorderCampaignsFromHtml'],
    reason: 'the campaign parser behind the pre-order import, exported for preorder-policy.test.ts',
  },
  {
    file: 'packages/plugin-shopify-import/src/api-customers.ts',
    names: ['mapCustomer'],
    reason: 'the customer mapper behind fetchCustomers, exported for contact-phone.test.ts',
  },
  {
    file: 'packages/plugin-shopify-import/src/write-products.ts',
    names: ['preorderAllowedFrom'],
    reason:
      'the per-variant pre-order rule behind the product writer, exported for preorder-policy.test.ts',
  },
  {
    file: 'packages/core/src/theme-import/bundle-store.ts',
    names: ['draftDigest'],
    reason:
      'used in the module; draft-preview.test.ts checks that a new draft save changes the preview cache version',
  },
  {
    file: 'packages/api/src/services/app-bar.service.ts',
    names: ['APP_BAR_TTL_MS', 'clearAppBarCache'],
    reason:
      'the TTL is used in the module and app-bar-cache.test.ts steps the clock past it; clearAppBarCache resets the per-process cache between tests',
  },
  {
    file: 'packages/blocks/src/components/loyalty/loyalty-panel.tsx',
    names: ['LoyaltyPanel'],
    reason:
      'the Loyalty widget panel is loaded by a dynamic import in loyalty-launcher.tsx (on first open), which the sweep does not follow',
  },
  {
    file: 'packages/core/src/loyalty/referrals.ts',
    names: ['inboxOf'],
    reason: 'the pure fraud key, asserted directly by v2-rules.test.ts',
  },
  {
    file: 'packages/core/src/loyalty/settings.ts',
    names: ['ReferralRewardSchema'],
    reason:
      'browser-safe loyalty v2 helpers for the admin and storefront UI built next (docs/loyalty-v2-interfaces.md); ReferralRewardSchema also shapes the settings schema in the module',
  },
  {
    file: 'packages/core/src/loyalty/schemas.ts',
    names: ['LOYALTY_RULE_TYPES'],
    reason:
      'the lists the v2 admin pickers read (built next, docs/loyalty-v2-interfaces.md); used in the module by the input schemas',
  },
  {
    file: 'packages/core/src/loyalty/notify.ts',
    names: ['LOYALTY_TEMPLATES'],
    reason:
      'the loyalty email template ids the packages/notifications templates are added under next (docs/loyalty-v2-interfaces.md, Emails)',
  },
  {
    file: 'packages/core/src/loyalty/campaigns.ts',
    names: ['boostFrom'],
    reason: 'pure step of campaignBoost, asserted directly by v2-rules.test.ts',
  },
  {
    file: 'packages/core/src/loyalty/ledger.ts',
    names: ['pointsHistory'],
    reason: 'used in the module by customerPoints and shopperPoints (v1 loyalty, 23 Nov)',
  },
  {
    file: 'packages/db/src/loyalty-schema.ts',
    names: ['LOYALTY_SOURCES', 'LOYALTY_STATUSES'],
    reason: 'used in the module as the loyalty_entry column enums (v1 loyalty, 23 Nov)',
  },
  {
    file: 'packages/core/src/loyalty/fixtures.test-util.ts',
    names: ['T0', 'settingsWith', 'addCustomer', 'signIn', 'deliveredOrder'],
    reason: 'test-only fixtures shared by the loyalty v2 suites',
  },
  {
    file: 'packages/core/src/serials/serials.fixture.ts',
    names: ['must', 'seedSerialShop'],
    reason: 'test-only shop shared by the serial number suites in core and api',
  },
]

function allowlistedNames(file: string): Set<string> {
  const out = new Set<string>()
  for (const e of ALLOWLIST) if (e.file === file) for (const n of e.names) out.add(n)
  return out
}

type Violation = { file: string; name: string; line: number }

async function findViolations(): Promise<Violation[]> {
  // Map @commerce/<dir> -> entry file paths (package.json "exports" targets ending in .ts/.tsx)
  const packagesRoot = path.join(ROOT, 'packages')
  const pkgDirs = readdirSync(packagesRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
  const nameByDir = new Map<string, string>()
  const entryFilesByDir = new Map<string, Set<string>>()
  for (const dir of pkgDirs) {
    try {
      const pj = JSON.parse(readFileSync(path.join(packagesRoot, dir, 'package.json'), 'utf8'))
      if (pj.name) nameByDir.set(dir, pj.name)
      const set = new Set<string>()
      for (const v of Object.values(pj.exports ?? {})) {
        if (typeof v === 'string' && /\.tsx?$/.test(v))
          set.add(`packages/${dir}/${v.replace('./', '')}`)
      }
      entryFilesByDir.set(dir, set)
    } catch {
      // no package.json / exports field — nothing to register
    }
  }

  const allFiles = await listFiles(['apps', 'packages'], { includeTests: true })
  const packageImportedExternally = new Set<string>()
  const importTexts: { file: string; text: string; isTest: boolean }[] = []
  for (const f of allFiles) {
    const rel = toRel(f)
    const isTest = /\.test\.tsx?$/.test(rel)
    const sf = loadSourceFile(f)
    const ownDir = rel.startsWith('packages/') ? rel.split('/')[1] : null
    for (const imp of parseImports(sf)) {
      importTexts.push({ file: rel, text: imp.text, isTest })
      if (!imp.hasValue) continue
      const specPkg = imp.specifier.startsWith('@')
        ? imp.specifier.split('/').slice(0, 2).join('/')
        : imp.specifier.split('/')[0]
      if (!specPkg.startsWith('@commerce/')) continue
      if (specPkg.replace('@commerce/', '') !== ownDir) packageImportedExternally.add(specPkg)
    }
  }

  const pkgFiles = (await listFiles(['packages'], { includeTests: false })).filter((f) =>
    toRel(f).includes('/src/'),
  )
  const violations: Violation[] = []
  for (const f of pkgFiles) {
    const rel = toRel(f)
    const dir = rel.split('/')[1]
    const pkgName = nameByDir.get(dir)
    const isEntry = (entryFilesByDir.get(dir) ?? new Set()).has(rel)
    const sf = loadSourceFile(f)
    for (const v of exportedValues(sf)) {
      if (isEntry && pkgName && packageImportedExternally.has(pkgName)) continue
      const named = new RegExp(`\\b${v.name}\\b`)
      const used = importTexts.some(
        (imp) => imp.file !== rel && !imp.isTest && named.test(imp.text),
      )
      if (!used) violations.push({ file: rel, name: v.name, line: v.line })
    }
  }
  return violations
}

/** One walk of every import in the repo, shared by both tests. */
let walked: Promise<Violation[]> | null = null
const violationsOnce = () => {
  walked ??= findViolations()
  return walked
}

// The walk is slow under a parallel sweep run, so 2 minutes per test.
describe('sweep: no-orphans', () => {
  it('every exported value in packages/*/src has an importer, or is allow-listed', async () => {
    const violations = await violationsOnce()
    const unlisted = violations.filter((v) => !allowlistedNames(v.file).has(v.name))
    expect(
      unlisted,
      `orphaned exports (no importer found):\n${unlisted.map((v) => `${v.file}:${v.line} ${v.name}`).join('\n')}`,
    ).toEqual([])
  }, 120_000)

  it('the allow-list has no stale entries (each name is still an orphan)', async () => {
    const violations = await violationsOnce()
    const stale = ALLOWLIST.flatMap((e) =>
      e.names
        .filter((n) => !violations.some((v) => v.file === e.file && v.name === n))
        .map((n) => `${e.file}: ${n}`),
    )
    expect(stale, 'now imported (or deleted): remove from ALLOWLIST').toEqual([])
  }, 120_000)
})
