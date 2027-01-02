# Rust account order page: "Leave a review" in Hindi markets

Branch `agent-pages` (from `origin/dev`), not pushed.

## Why

`render/account/order.rs` handed a delivered order back to Next with
`account-order:reviews-hindi` when the Reviews app was on and the market's language was Hindi,
because the review words were English only.

## What changed

- `order.rs`: the loader no longer hands back for Hindi. The input carries `locale` (the
  market's `x-market-locale`). `review_extra` draws "रिव्यू लिखें" / "आपने रिव्यू दिया" and the
  stars' label "आपने 5 में से N स्टार दिए" in Hindi, as `OrderLineReview` does with
  `accountReviewWords('hi')`.
- `review_words(hi)`: every word the sheet uses, English (`data/account-reviews.ts`) or Hindi
  over it (`data/hi/account-reviews.ts`). It goes to the script as `D.t`; `{n}` and `{name}` are
  filled in by the script (the TS copy has functions there).
- `order_review.js`: all its words now come from `D.t` (title, close, Delivered, "Order #",
  question, rating, star labels, rating names and value, field labels and placeholders, photo
  words, Cancel/Submit/Sending, thanks, Done, the error messages).
- The rest of the page stays English in a Hindi market, as React draws it (only the review parts
  read the locale).

## Parity

- `tools/page_parity/account_order_stubs/next-headers.ts` answers `x-market-locale` from the
  case's `locale`.
- `gen_account_order.tsx`: two new cases, `reviews-mixed-hindi` and `reviews-all-done-hindi`.
  36 cases now (34 before, all unchanged).
- `order_page_matches_react` passes all 36; `review_sheet_script` checks the Hindi words reach the
  script. Full crate: 449 passed, 6 ignored.
- Not checked: the sheet itself in a browser (it is client-only; the words were copied from the
  TS files by hand).

## To check after release

- A delivered order on the Hindi market (`/hi/account/orders/<n>`) with Reviews on should no
  longer have `x-plain-skip-reason: account-order:reviews-hindi`; open the sheet and see Hindi.
