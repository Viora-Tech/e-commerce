# EMI app redesign: two cards, EMI options sheet, cart and checkout lines, new admin page

**9 December 2026, on `dev`.** Follows `2026-12-08-emi-widget-razorpay-style.md`. Owner-approved
plan, built from the Figma page "EMI · Redesign (8 Dec)" (file `YmMNC5JOimqg61sI0eFI5a`: 1a
1240:164, 1b 1241:163, 2a 1242:163, 2b 1243:163, 3 1244:163, logos 1257:176).

## Shopper side (`packages/blocks`)

- **Product page widget** (`app-blocks/emi-offer-cards.tsx`): two cards side by side, stacked
  under 40rem. Card EMI (Razorpay, Cashfree): "No Cost EMI" green badge only when a card plan
  costs nothing, else a neutral "EMI on cards"; "from ₹X/month"; four bank tiles (HDFC, ICICI,
  SBI, Axis first, then other banks with a square mark) and "+N banks" (N = Razorpay banks not
  shown, debit codes counted once; hidden when the bank list is unknown); "View plans →".
  Cardless EMI · Pay later (Snapmint): Snapmint wordmark, "from ₹X/month", "View plans →". A
  card hides when its provider has no plan. Then the merchant's offers line (off by default)
  and "Secured by Razorpay · Your bank sets the final plan at payment" (on by default, only
  with Razorpay).
- **One-line layout** (`EmiOffersBlock layout="line"`): "or ₹X/month with EMI · View plans"
  ("with No Cost EMI" when a card plan is free), for the cart and checkout.
- **EMI options sheet** (`emi-sheet.tsx`, `emi-row.tsx`): its own `<dialog class="emi-sheet">`,
  a full-height panel from the right on desktop, a bottom sheet with a grab bar under 40rem;
  backdrop tap and Escape close it. Header "EMI options" + product name · price (the product
  page passes the title). Tabs Credit card EMI / Debit card EMI / Cardless & Pay later (short
  names on phones; empty tabs hidden). Rows: logo tile, name, No Cost EMI badge, "from ₹X/mo",
  `<details name>` accordion (one open), a Tenure | Monthly | Interest | Total table of radios
  (phones fold Interest under Monthly and drop Total). Four rows, then "Show N more banks".
  Notes on GST/processing fee, Snapmint's check, and (Razorpay cardless or pay later on) "More
  cardless EMI and pay later options show at payment, through Razorpay". Foot: the picked plan
  ("HDFC Bank · 6 months", "₹4,483/month" or "₹2,690 now + ₹4,035/month", badge) and **Buy with
  this plan** (kept, same `onBuy` flow and `?pay=`); without `onBuy` (cart, checkout, theme app
  block) no button and a different fine print. First pick: the first row's longest No Cost
  plan, else its shortest. Razorpay without its bank list still falls back to Razorpay's widget.
- Pure logic in `app-blocks/emi-sheet-view.ts` (tabs, rows, picks, cards, bank tiles, interest
  shown) and `emi-logos.ts` (code → logo). Old `emi-plans-list.tsx`, `emi-bank-list.tsx`,
  `emi-plan-row.tsx` removed; `emiMarks`, `showsNoExtraCost`, `bankGroups` gone from
  `emi-offers-view.ts`.
- CSS moved out of `component-app-blocks.css` into `styles/component-emi.css` (imported by
  `shared.css`); theme tokens, rem, logos on white tiles.
- **Logos**: 25 bank wordmarks (Razorpay codes) in `apps/storefront/public/emi-logos/banks/`;
  square marks for HDFC, ICIC, SBIN, UTIB, KKBK, INDB, BARB, FDRL, CITI plus Razorpay, Snapmint,
  Cashfree marks and the Snapmint wordmark, taken from the Figma logos frame, in
  `public/emi-logos/marks/` and `public/emi-logos/`. Banks with only a wordmark show it in a
  wider tile; unknown banks show initials. The admin preview's copies are in
  `apps/admin/public/emi-logos/`. `emi-logos/` added to the storefront proxy matcher's skip list
  (like `courier-logos/`), or the files would 404.

## Settings (`packages/plugin-emi/src/offer.ts`)

Still `store.apps.settings['emi-pay-later']`, no migration. New, all with defaults, so settings
saved before read unchanged:

- `razorpay`: `credit` true, `debit` true, `cardless` true, `payLater` false, `minOrderPaise`
  ₹3,000, `noCostMonths` [] (3/6/9/12 only).
- `snapmint`: `minOrderPaise` ₹1,500, `showDownPayment` true.
- `placements`: `productPage`, `cart`, `checkout` true; `tiles`, `offersLine` false;
  `securedBy` true.
- `offersText`: '' (max 120; shows only with `placements.offersLine` on and text typed).
- `enabled` (master), `providers`, `minPricePaise` unchanged (`minPricePaise` is "Lowest product
  price").

`emiOffersConfig` now adds `minPaise` per provider, `display` (`emiDisplayOf`) and `placements`.
`providerOfferFor(provider, price, display)` drops a provider below its own minimum, drops
debit/credit banks the merchant turned off, and makes the ticked months No Cost EMI
(price ÷ months rounded up, `noCost: true`, no extra). The offer carries `display` to the block.

## Storefront

- Product page: `emiConfigWhere(config, 'productPage')` (`lib/emi-tiles.ts`) gates the cards and
  the app block's context; the theme embed still has to allow it. Title passed through
  `EmiOffersProvider`.
- Product tiles: now need the app's **"from ₹X/month" on product tiles** switch (off by
  default) as well as the theme embed's "On product cards".
- Cart page (`cart/cart-contents.tsx`): the line under the total/UPI row, for the total after
  discount, from `storeKeptEmi` (renamed from `storeTileEmi`; never waits on a provider), India
  only. The cart drawer is not changed (it is unpublished on Waimers).
- Checkout payment step (`checkout-payment-step.tsx`): the compact line under the ways to pay,
  for `payNowPaise`, when Razorpay, Cashfree or Snapmint is offered, not in another currency and
  not covered by cards. **Display only**: no change to `placeOrder`, totals, preselect or the
  payment flow; the sheet has no Buy button. The older EMI line under the total stays.

## Admin (`apps/admin/src/components/apps/emi/`)

Rebuilt on frame 3, same app frame (PageHeader, Alert, SaveBar, DataCard / SettingsCard), wider
column (72rem) for the preview: Razorpay EMI card (status chip, show switch, four kinds,
lowest order amount, No Cost EMI month ticks with a cost-to-you hint at ~15% a year on a ₹25,000
sample, banks note), Snapmint card (show under = Cardless EMI · Pay later as a fixed value,
lowest order amount, part paid now, Open Snapmint), Cashfree card (switch, or Connect Cashfree
to Settings → Payments), "Where shoppers see it" (master switch, the six placements, offers line
text, lowest product price). Right column: live preview of the two cards for the sample price
(worked out by `emiOfferFor` from the unsaved form, providers taken as ready, estimate amounts)
and a Setup checklist. Copy in `data/emi.ts`, Hindi in `data/hi/emi.ts`. `provider-option.tsx`
removed.

## Decisions kept from the owner

1. Buy with this plan stays (secondary button at the sheet's foot).
2. Offers line: a setting, off by default, merchant-typed text; no offers data source.
3. No Cost EMI: no months by default; ticked months are display only.
4. Product tiles line: off by default (switch).
5. Cart and checkout: both on; checkout shows the compact line + sheet, not full plans inline.
6. Razorpay pay later: off by default.

## Follow-ups

- **No Cost EMI is display only.** Checkout and Razorpay still charge the bank's interest unless
  the merchant sets the matching No Cost EMI offer in the Razorpay Dashboard. Later: read
  Razorpay's offers, or apply a subvention discount at checkout.
- No Cost EMI applies to every bank offering the month; the frame's "Banks" picker is not built.
- Offers line has no data source (Razorpay Offers API not read); merchant types it.
- Razorpay cardless / pay later switches only add a note in the Cardless tab; their providers
  (LazyPay, ZestMoney…) are not listed from the Methods API yet.
- Admin preview has no Phone/Desktop toggle or product picker; it is drawn in admin styles.
- "+N banks" and bank tiles in the admin preview are samples (the bank list is read by the
  storefront server only).
- Stores that showed the tile line through the theme embed now need the app's tiles switch on
  (owner chose off by default).
- `packages/blocks/test/app-blocks.test.ts` still has its one unrelated failure (`owners`
  carries `appId`), as on 8 Dec.

## Tests

- `packages/plugin-emi/test/offer.test.ts`: defaults, old settings, partial groups, No Cost
  months, Razorpay minimum, debit off, display handed over. `blocks.test.tsx`: the cards markup.
- `packages/blocks/test/emi-offers-view.test.ts`: tabs, rows, logos, bank tiles, cards, picks,
  interest shown.
- `apps/storefront/src/lib/emi-tiles.test.ts`: placements (`emiConfigWhere`), tiles off by
  default, the cart line amount.
