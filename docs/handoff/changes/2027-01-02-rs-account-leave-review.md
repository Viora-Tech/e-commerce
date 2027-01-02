# Rust account order page: "Leave a review"

**What changed.** The Rust storefront's account order page (`apps/storefront-rs/src/pages/render/account/order.rs`)
no longer hands delivered orders back to Next when the Reviews app is installed. Under each
delivered item it draws what React draws: "Leave a review" (a button) or "You reviewed this" with
the stars given. The loader ports `orderReviews` (`lib/account-reviews.ts`): the variant's product,
the shopper's earlier review by account or email (`buyerReviews`), no button for an archived
product without a review.

The sheet the button opens is `account/order_review.js`, a plain-JS copy of React's `ReviewSheet`
(stars, title, review, photos, name, then the thanks). Photos go to the Reviews app's
`/reviews/photo`, as React's do. The review posts to a new theme action,
`/theme-actions/review-leave` (`app/-s/[storeId]/theme-actions/[action]/route.ts`), which runs
the same `leaveReviewAction` React's sheet calls (same-origin only). After a sent review, closing
the sheet reloads the page so it shows "You reviewed this".

**Still handed back.** A Hindi market (`account-order:reviews-hindi`): the sheet's words are
English in Rust.

**Checks.** Parity: `tools/page_parity/gen_account_order.tsx` gains `reviews-mixed` and
`reviews-all-done`; the generator now renders the real `OrderLineReview` with the dialog stubbed
closed (`account_order_stubs/closed-dialog.tsx`; Base UI draws nothing while closed).

**Live.** Needs a release (the Next route) and `account-order` in `STOREFRONT_RS_PAGES`.
