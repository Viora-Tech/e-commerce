# Plain product buy box: videos and launch dates (Next + Rust), branch rust-move

Step 5 of the buy-box apps job (Rust move), first half. Only on `rust-move`; nothing reaches the
live shop.

## What changed

- **Videos** (`main-product:video` hand-back removed on both sides). The gallery draws a video
  slide (`<video controls muted playsInline>`, its smaller copy `compact_url` once made) and a
  video thumbnail, exactly as React writes them; the lightbox and its arrows count pictures only;
  share pictures and structured data leave videos out. The island maps slide positions to
  lightbox pictures for zoom and for a variant's reordered gallery.
  - Next: `plain-html/main-product/{html,island,load,types}.ts`.
  - Rust: `main_product/{html,load,mod,seo}.rs`, `product_ld.rs`.
- **Launch date ahead** (`main-product:launch` removed on both sides). The loader passes the launch
  as words (`formatInZone` medium/short, India time; Rust `when_ist` matches Node's en-IN output,
  "Sept" included) and the countdown at load time; the writer draws "Launches <date>" and a
  disabled "Launching in 3d 0h" button and stands down the stock bar, UPI note, breaks cards and
  dispatch line, as `ProductView` does. The island counts down every 30 s, reloads at launch, and
  the EMI sheet's Buy says "Not out yet".
- `gen_main_product.ts`: generator cases for a launch and for videos (Rust test `matches_next`).
- `whole.py`: 3 video cases (tagged `media` / `product_media` rows) and 3 launch cases (launch days
  out); the restore removes them.

## Checks

- Parity after the Liquid speed changes (before this work): pages 38/38, products 17/17.
- After: `whole.py --products` 23/23 plain cases equal, pages 38/38, "restored exactly".
- `cargo test main_product`: 14 pass. TS typecheck and biome clean.
- Browser: zoom after a video opens the right picture; a variant's reorder keeps the lightbox in
  step; a launching page has the countdown, no cards, EMI "Not out yet", no console errors.

## Left

- Pre-order (about 1.5 days per side) and markets prices abroad (about 1.5 days per side): see
  `apps/storefront-rs/docs/pages-progress.md`.
