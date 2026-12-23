# Leave a review from the account order page (23 Dec 2026)

- On a delivered (not cancelled) order, each item the shopper has not reviewed gets "Leave a review"
  when the Reviews app is installed. It opens a bottom sheet on phones and a dialog from `sm`
  (Figma 1440:16068 / 1440:16145): gold 1 to 5 star radio group, optional title, text, photos
  (the app's `/reviews/photo` endpoint and its 5-photo limit), name prefilled from the account.
- Items already reviewed show "You reviewed this" with their stars.
- `leaveReviewAction` (`apps/storefront/src/lib/account-review-actions.ts`) uses the signed-in
  customer, checks the order is theirs, delivered and holds the product, runs the app's
  `purchaseOf`, then `submitReview`, so the app's publishing setting decides "Thanks! Your review
  is live" or "Thanks! Your review shows once the shop approves it". No settings or defaults changed.
- New in the Reviews app: `buyerReviews` (`packages/plugin-reviews/src/account.ts`).
- `DialogContent` (packages/ui) takes `container` and `overlayClassName`, so a shop dialog can
  mount inside the account's `.ck` frame and keep its palette and branding.
- New `.ck` tokens: `--ck-star`, `--ck-star-ink`, `--ck-scrim`. Checkout icons: `star`, `camera`.
- Hindi: `apps/storefront/src/data/hi/account-reviews.ts`, picked by the market locale header.
