# Rust product pages with the Reviews app's widget

Branch `feat/rust-pdp-reviews`, made from `feat/rust-pdp-addons` (e13a8474b). Not pushed.

## Why

Live `/products/8k-dongle` (1 Jan) goes to Next with
`x-rust-fallback: skip:blocks:KitProductReviews:reviews`. With the Reviews app installed, the
Blocks product page's Reviews block (`KitProductReviews`) handed back because the app's React
widget (`ReviewsWidget`) had no Rust port on Blocks pages.

## What changed

- New `apps/storefront-rs/src/pages/render/blocks/product_reviews.rs` writes React's
  `KitProductReviews` + `ReviewsWidget` as the server render draws them. It covers:
  - the summary: the average, stars and per-star bars;
  - "Write a review", "Sign in to review", or nothing for `not_buyer`, plus the only-buyers note;
  - the filter chips. "With photos (n)" shows only when photos are on and some review has them;
  - the first six cards: verified badge, title, text, photos, the store's reply and the helpful
    button;
  - "Show more reviews";
  - the closed form dialog: stars, title, text, photo picker, name, email (only when not known),
    the spam trap and the verified-order note.
- The data comes from the plain product page's existing loader
  (`main_product/reviews_widget.rs::load`, Next's `productReviews`):
  - published reviews only, in the app's sort, 100 at most, with their photo copies;
  - the signed-in shopper's write state, name and email (`purchaseOf`).
- `product_below::load` reads the data only when a Reviews block is drawn and the app is on.
  `Chrome::load_product` now takes the shopper (`render/mod.rs` passes it).
- `product_below_parts::product_reviews` draws the widget. It hands back with a reason when it
  cannot:
  - `blocks:KitProductReviews:link`: a review request link (`?review=`). The signed token makes
    the shopper a verified buyer, and Rust cannot check it. The plain page hands back the same way.
  - `main-product:rust-reviews-settings` / `main-product:rust-reviews-rating`: the loader's own
    reasons (settings Zod might read differently, a rating outside 1 to 5).
  - `blocks:KitProductReviews:reviews`: the app is on but the data was not loaded (should not
    happen).
- New `product_reviews_script.js`, added through `product_below::script_body` when the widget is
  drawn. It does in the browser what React's components do:
  - **Chips**: a card stays mounted while it stays listed, so its vote stays, as React keeps it.
  - **"Show more"**: six at a time.
  - **Helpful**:
    - posts to `/reviews/helpful`;
    - shows "Thanks!" and the count;
    - on failure, undoes the vote and shows the failure line.
  - **The form**:
    - a fresh form each time it opens;
    - stars with the spelled-out rating;
    - photos shrunk in the browser, uploaded to `/reviews/photo`, and shown as removable tiles
      with "Adding photo..." placeholders;
    - posted to `/reviews/submit` with the same fields;
    - the same error texts and "Sending...";
    - the thank-you screen. Done reloads after a published review and closes after a held one.
  - **Opening on arrival**: the form opens on `?write_review` or `?write=1` while writing is open.
- Every card's HTML rides in the script's data, so cards that a chip or "Show more" adds are the
  same bytes as the server render.
- Nothing posts through a server action: the three `/reviews/*` routes are Next route handlers,
  the same ones the plain page's island already uses. No control is left dead.

## Parity

- `tools/page_parity/gen_blocks_reviews.tsx` writes `testdata/product_below_reviews.json`: React's
  `renderToString` of `KitProductReviews` for 10 cases:
  1. no reviews;
  2. no reviews, signed out, only buyers, no product image;
  3. some reviews (reply, empty title, line breaks);
  4. signed-in verified buyer (order note, known name, no email field);
  5. not a buyer;
  6. photos (with and without a thumb);
  7. photos off;
  8. many pages (14 reviews);
  9. a half star and uneven bars (33.33333333333333%);
  10. escaping in names, text, reply, store name, product title, photo and image URLs, and the
      known name.
- `product_below_tests.rs`:
  - `reviews_widget_as_react_draws_it`: all 10 byte for byte, through the block's `draw`.
  - `reviews_hand_back_with_a_reason`.
  - `reviews_script_has_every_card`: the script carries all 14 cards, and the first six are in the
    page. It also checks the chips' keys and that `</script>` cannot close the data.
- `reviews_widget.rs::only_published_reviews`: every list query keeps `status = 'published'`
  (hidden, pending and rejected reviews never show).
- `tools/page_parity/check_blocks_reviews_script.tsx` is a browser check in jsdom. React's widget
  is hydrated over the server HTML, and the Rust script runs over a copy. Both get the same 27
  steps:
  - chips, votes that work and fail, "Show more" twice, the photos chip;
  - opening the form, sending with no star, picking a star;
  - two uploads (one refused), an upload in flight, removing a photo;
  - a refused send, a send in flight, the held thank-you screen, Done;
  - opening again (a fresh form), a second held send, Done, opening again, Close.

  After every step the two `#reviews` match (attribute order and React's `<!-- -->` aside): all
  10 cases pass. Breaking the script on purpose ("Thanks!", "Adding photo...", "Sending...",
  the disabled button, the page size, the no-match text, the photo error) makes the check fail.
- Live (read-only `curl`, 1 Jan, /products/8k-dongle): React's widget markup has the same tags.
  Its 52 class strings all appear in the generated cases.
- `cargo test --bin storefront-rs pages::`: 182 passed, 1 ignored.
- Not run: `whole.py` and shadow runs (they need a local database and servers). Not tested in the
  browser: the `?write_review` auto-open and the reload after a published review.

## To check after release

- `curl -sI https://www.waimers.in/products/8k-dongle`: `x-rust-fallback` should be gone. If
  another reason shows, that one is next. The add-ons branch must be released too for the pages
  that hand back with `KitAddOns:preorder`.
- On a live product page: chips, "Show more", a helpful vote, and the form, sent once with a test
  review that is then deleted in the admin.
