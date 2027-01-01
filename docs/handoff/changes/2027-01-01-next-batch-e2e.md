# next-batch: drawer preload kept for shoppers only, and the local end-to-end round (1 Jan 2027)

On `next-batch` (see [the batch note](2026-12-31-next-batch.md)).

## Drawer preload merged, not for bots

`feat/drawer-preload` ([its note](2026-12-31-drawer-preload.md)) is merged. Owner's decision: keep
the preload, skip it for known bots. The loader (`lib/cart-frame.ts`, `CART_FRAME_LOADER`) does not
warm the frame when `navigator.webdriver` is true, the user agent is empty, or it matches the
server's bot list (`BOT_USER_AGENT`, now exported from `@commerce/core/marketing` `short-links.ts`;
`isBotUserAgent` uses it). The press still builds the frame. `generated/shim.js`: the loader part
was regenerated the same way as before (old loader text replaced by the new, exactly once).

## Found and fixed in the round

| Bug | Fix |
| --- | --- |
| Rust `theme-actions/cart-add` read only JSON and urlencoded bodies. An imported theme's card Quick add posts `FormData` (multipart): Rust answered 422 "Choose a product" where Next adds it. | `form_fields` in `storefront-rs/src/actions/mod.rs` reads multipart text fields (`forms::parse_multipart`), like `req.formData()`. A multipart body Rust cannot read goes to Next (`x-rs-fallback: cart:multipart`). Test `theme_lines_from_a_browser_form_data_post`. |
| `ADD_TO_CART_SELECTOR` looked for `form[action*="/cart/add"]`, but the renderer writes an imported theme's `/cart/add` as `/theme-actions/cart-add`. Glide collection pages never warmed the frame. | Selector also matches `form[action*="/theme-actions/cart-add"]` (test added). |

## The local round (servers on a migrated copy of the local DB, 0328-0332 applied to the copy only)

Next (3710) and storefront-rs (4610) with every page kind in `STOREFRONT_RS_PAGES`,
`STOREFRONT_RS_ACTIONS=cart,delivery,drawer`, `PAGE_STYLES=on`. Chromium, outside requests blocked.

- Imported theme (Glide): home, collection, product, page, blog, cart, `/collections` from Rust;
  search hands back `skip:own:MainSearch:cards`; help, track, account and the token pages hand back
  `<kind>:liquid` (planned).
- Blocks theme (Waimers native v2, roles switched in the copy and switched back): collection,
  product, page, blog, search, cart, `/collections`, help, track, the four token pages from Rust;
  home hands back `skip:blocks:BlocksProductGrid:pictures`, `/account` signed out hands back
  `skip:account:signed-out` (planned).
- Token pages (tokens made with the TS signers): COD confirm and cancel, newsletter confirm,
  resubscribe then unsubscribe, review stop: each button posts, lands on the right result page and
  changes the row (order `cod_verification` / cancelled + note, signup confirmed, customer
  `accepts_marketing`, `review_request.opted_out_at`). Track order: wrong contact →
  `?error=not-found`; right one → `/checkout/thank-you/47`.
- Signed-in `/account` (dev sign-in code): Rust page lists the orders, Completed tab has Buy again
  (adds order #39's one line), Sign out removes `wc_customer` and lands on `/`; `/account` then goes
  to sign in.
- Drawer: warmed after load on Rust collection and product pages (both themes); first press opens
  it in about 0.13 s on a Blocks card and product page (at the press, before the add answers),
  0.23 s on Glide's product page (on `cart-added`, as designed). A refused add (forced 422) opens
  then closes it, and the page shows the reason. Googlebot user agent or `navigator.webdriver`: no
  frame until the press. `GET /theme-actions/cart-drawer` answers from Rust and its JSON is the same
  as Next's for the same cart (Rust stopped, same cookies). The drawer UI itself still reads its data
  with the frame page's server action; nothing calls the GET route yet.
- `tools/shop-check` on both themes: same results as the previous `rs-live` round; the extra
  console errors are the blocked outside fonts and pictures.

Not fixed (seen, older than this batch): Glide's card Quick add is a plain form post, so it opens
the cart page, not the drawer; `/policies/*` 404 on the local store (no policies).
