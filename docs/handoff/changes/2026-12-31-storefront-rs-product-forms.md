# storefront-rs: priority image, other product page looks, kit rows on a product page, odd settings (31 Dec)

Branch `storefront-rs-product-forms` (from `origin/dev` f02b47b64). Not pushed or merged. Nothing
changes for shoppers until `STOREFRONT_RS_PAGES` sends these pages to Rust.

## Done (each byte-equal with React's server HTML)

- **Priority image** (`home.rs`): a "load first" Image block with no sized copies is drawn as the
  bare eager `<img>`. React does ask for it early, but on the real page Next sends that request
  as an HTTP `Link` header (React `onHeaders`, `reactMaxHeadersLength` 6000), not as a `<link>` in
  the head. So the page HTML is the same `<img>` either way, as for every other eager bare
  picture. It no longer hands back. Rust sends no `Link` header at all (true before this change
  too, for every page).
- **Other product page looks** (`product_parts.rs`, `product_kit.rs`, `product_script.rs`): the
  plain gallery (thumbnails, stacked, framed with rail, natural, no zoom), the lit stacked gallery,
  the button, dropdown and swatch pickers (also "fine"), and the compact Buy buttons (outline,
  default, dark, raised, without quantity or Buy now). The page script swaps them for each variant
  and runs them: picker match, stepper, Add to cart ("Adding", "Added to cart", header count,
  `commerce:cart-added`), Buy it now, gallery row swipe, thumbnails, rail, arrows, zoom.
- **Kit rows on a product page**: Folds and the spec sheet read the page's fields and policies,
  outside the product section and inside a Product block; Trust tiles outside the section;
  the trail (`KitProductTrail`) is the product's trail anywhere on a product page.
- **Odd settings**: Columns gap read with JS `Number()` rules (text, blank, flags, lists,
  `NaNrem`); Timeline text as a number or flag; JSON text that is not Lexical is plain text (only
  a `type: "root"` root counts as Lexical, as `asLexical`); a Folds row whose words the sanitiser
  empties is drawn with no body, as React.

## Proof

- New tool `tools/page_parity/gen_blocks_product.tsx`: draws product page trees with the same
  metadata the product route gives. It first re-draws the 7 old `product_buy_*.html` fixtures and
  gets them byte-equal (so the tool is right), then 154 new trees
  (`testdata/product_extra_trees.json`) over 7 products (in stock, sold out, pre-order, no price,
  not sold here, many pictures, one variant). Output `testdata/product_page_cases.json`:
  161 of 161 equal, none handed back.
- New tool `tools/page_parity/gen_blocks_odd.tsx` → `testdata/odd_cases.json`: 43 of 43 equal.
- Home cases: 211 of 212 equal; `image-priority-plain` now draws. Only `carousel-later-products`
  still hands back (a test grid with no card).
- `cargo test --bin storefront-rs`: 337 passed, 0 failed, 6 ignored.
- happy-dom click-through of the new script parts (buttons and dropdown pickers, framed gallery,
  dark compact buttons): variant pick updates price and `?variant=`, stepper, Add to cart post
  with quantity 2, "Added to cart", header count, thumbnail and arrow, zoom, Buy it now post.
- Template scan: only loader data and header/footer data remain (as before).

## Still handed back

- Compact Buy buttons with a Quantity breaks deal on the product (`BlocksBuyButtons:compact-breaks`).
- Inside a Product block (`KitProduct`): the lit gallery, the soft picker and the full buy buttons.
- Lexical JSON copy (the retired field) in Folds, Text, Timeline, UPI.
- A Folds row whose text is `true`; Timeline text that is a list or an object.
- `KitSocialPost` with an unknown network (React throws there).
- The form page `/forms/<slug>` and its submit stay on Next (see below).

## Not done: the form page

`/forms/<slug>` is not ported. It is not one of the theme pages Rust draws: it has its own
document (`app/-o/[storeId]/layout.tsx`: checkout look, `DocumentStyles page="form"`,
`themeToCss`, Next font class names, logo and favicon lookups) and a client page with a
signature pad, live agreement text, file list and its own checks. None of that exists in Rust
yet, and it cannot be proven equal without that document. The submit was not ported either
(rate limit, file storage, outbox event would all need proof). A helper started on it in another
worktree but left no work.

## Not checked

- No real browser run and no whole page against a running Next; the script check was happy-dom.
- The lens magnifier on hover is not in the script (as before).
- The `Link` preload header Next sends for eager bare pictures.
