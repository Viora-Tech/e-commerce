# EMI options sheet polish: one scroll area, tabs, AMEX logo, bank order, motion

**9 December 2026, on `dev`.** Fixes from the owner's look at the live sheet (Waimers, Hitscan
Hyperlight N, desktop, dark theme). Follows `2026-12-09-emi-app-redesign.md`.

## What was wrong and what changed

1. **Double scrollbars.** The tab bar (`overflow-x: auto`) is a scroll container, so as a flex
   item it could shrink to nothing: it got squeezed and drew its own little scrollbar, beside the
   body's and the page's. Now head, tabs and foot are `flex: none`, the body is the only scroll
   area (`min-height: 0`), the tab bar hides its scrollbar, and the page is locked while the sheet
   is open (`html:has(.emi-sheet[open]) { overflow: hidden; scrollbar-gutter: stable }`, no
   sideways shift; `base.css` already reserves the gutter). The body's scrollbar is a slim thumb
   in the theme's ink (no Windows arrow buttons; `scrollbar-width: thin` where
   `::-webkit-scrollbar` is not supported).
2. **Tabs clipped.** Same cause. The tab bar now keeps its full height and stays under the
   header while the list scrolls.
3. **American Express logo cropped.** `banks/AMEX.svg` (and 14 other wordmarks: BARB, CITI,
   CNRB, FDRL, HDFC, ICIC, IDIB, IOBA, KARB, PSIB, PUNB, SBIN, SIBL, UBIN) had `width`/`height`
   but no `viewBox`, so in an `<img>` they drew at their own size and were cut. Added
   `viewBox="0 0 w h"`. AMEX is a square logo, so it is now a square mark
   (`marks/AMEX.svg`, admin copy too). The logo tile's grid track is its inner box, so tall logos
   (Standard Chartered) shrink to fit instead of overflowing.
   **Bank order:** Razorpay lists banks by code, which put American Express first. Rows and the
   card's four tiles now go HDFC, ICICI, SBI, Axis, Kotak, then the rest by name, American
   Express last (`compareBanks` in `emi-sheet-view.ts`, `POPULAR_BANKS` / `LAST_BANKS` in
   `emi-logos.ts`). The sheet now opens on HDFC.
   **AMEX rates checked** against Waimers' live Methods API (9 Dec): AMEX `min_amount` 500000
   (₹5,000), 14% a year for 3 to 12 months, 15% for 18 and 24. `parseRazorpayEmiPlans` reads it
   like any credit bank; ₹10,999 gives 3 months ₹3,752 (₹258 interest) and 24 months ₹533, the
   figures in the owner's screenshot. Nothing AMEX-specific needed.
4. **Motion.** The sheet slides in from the right (up on phones) over a fading backdrop and
   slides out before it closes (`data-closing` set by `closeAnimated` in `emi-offers-block.tsx`;
   close button, backdrop tap and Escape all use it; a timer backs up `animationend`). Banks open
   and close by height (`::details-content` + `interpolate-size`, Chrome; instant elsewhere) and
   the table fades in everywhere. The tab underline grows in, and the list fades in on a tab
   switch (body keyed by tab, which also starts it at the top). Plan rows and bank rows
   transition their colours. 150 to 260 ms. Reduced motion: fades only, no sliding or growing.
5. **Cards in the buy box.** Measured on live at 1280, 1440, 1920 and 390: the card fits its
   column at every width (the "cut" card in the screenshot was under the open drawer). Two cards
   (harness with Snapmint) fit at 1280 to 1920 and stack at 390; "+N banks" wraps under the
   tiles when a card is narrow.

## Tests

- `packages/blocks/test/emi-offers-view.test.ts`: bank order (Razorpay's code order in, popular
  first, AMEX last), first pick HDFC, card tiles in the same order, AMEX square mark.
- `packages/plugin-emi/test/razorpay-plans.test.ts`: AMEX from the live Methods API shape (₹5,000
  minimum, two rates, ₹10,999 figures).

## Not verified

- Local Waimers has a placeholder Razorpay key, so the local storefront shows only the Snapmint
  card; the bank list sheet was checked in a harness rendering the real `EmiOffersBlock` with
  Waimers' live Methods data and the real CSS (light and dark, 1280 to 1920 and 390).
- Firefox and Safari not opened (no `interpolate-size` there: banks open instantly, still fade).
