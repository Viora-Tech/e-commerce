# Shopper check before and after every release (31 Dec 2026)

Live bugs slipped through because only unit tests ran: the card Add to cart did nothing on Rust
pages, the Cart & upsell frame `/cart/drawer-frame` answered 404 on live, and one card click once
added 2 items. `tools/shop-check/` now clicks through the shop like a shopper.

## What it is

- `bun --no-env-file tools/shop-check/run.ts --base <url> [--store waimers]`: Playwright (root
  `package.json`, 1.63.0; falls back to the installed Chrome), desktop 1440 wide then phone 400 wide,
  each in a fresh context. Steps: home, collection (render header, sort, filter + Apply, page 2),
  card Add to cart (+1 exactly, URL unchanged, "Added", drawer frame 200 and opens), product page
  Add to cart, cart page +/−/Remove and totals, Checkout loads (never filled in), search, header
  menus, footer links, then it empties its own cart.
- Report: table on stdout, `report.json` and failure screenshots in `<temp>/shop-check/<time>/`
  (or `--out`). Exit 1 on any FAIL.
- How to run before a release (localhost 3100) and right after one (live): `tools/shop-check/README.md`.

## First live run (31 Dec, ~14:35 UTC)

1. Expected: card Add to cart on the Rust collection page FAILS on both viewports because the frame's
   document `/cart/drawer-frame` answers 404 (fix in progress). The add itself is right: +1 exactly,
   "Added", stays on the page. The check saw two document answers for the frame: 404, then 200;
   the frame never posted `ready` in 6 s.
2. `analytics.vioratech.in/script.js` fails with `net::ERR_SSL_PROTOCOL_ERROR` on every page (the
   analytics script's host has a TLS problem). It fails the strict home step on the phone run and
   adds a warning to every other step.
3. Shed prefetches: `/checkout/start` (and `/search` on the phone) prefetches answered 503
   (`render-admission.ts` sheds speculative requests while anyone waits). The real navigations
   worked; tagged `speculative:` and warn only.
4. Product page (Next) Add to cart, cart +/−/Remove, Checkout, desktop search overlay, menus and
   27 footer links all worked.

## Not done

- No `package.json` script alias (left the shared file alone); run the file directly.
- The phone search step (Waimers' tab bar opens `/search`, no overlay) was fixed after the live run's
  one retry and has not run since.
- Buy it now is not clicked (it would make a checkout on its own); Checkout from the cart covers it.
