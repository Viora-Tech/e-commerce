# Rust checkout step 10: the checkout form page in shadow (off)

Branch `agent-step10` (from `origin/dev` 1884d5537). This is step 10 of
`2027-01-01-rust-checkout.md` §3. Nothing is switched on, and nothing changes what a shopper
gets.

## What it does

Rust can now draw the checkout form page's server HTML (`/checkout` and `/checkout/now`). This
is React's `CheckoutForm` first paint, before it hydrates: the contact step, the other steps
mounted but hidden, the order summary, and the locked Pay button. It is byte-equal with React's
`renderToString` on 7 generated cases.

**Rust side:**

- `apps/storefront-rs/src/pages/render/checkout_page/mod.rs` does the drawing.
  - `hand_back(props, path)` says from the props alone what Rust does not draw. Each reason is
    logged as `checkout-page:<reason>`:
    - `signed-in`, `addresses`, `returned` (back after a failed payment), `phone-code`
    - `abroad` (another country, an abroad store or an abroad way to pay)
    - `deposit`, `emi-offers` (the EMI app's plans), `store-credit`
    - `empty-cart`, `digital-only`, `sold-out`
    - `deal` (an unknown quantity-break kind), `lender-blocked`
    - `sign-in` (an unknown sign-in method or social provider)
    - `path`, `shape` (anything unexpected)
    - `market-pricing` (a market with its own prices; see below)
  - `main_html` draws the page. `preloads` draws the logo `<link rel="preload">` tags that
    React hoists.
  - The totals come from the existing Rust `checkout_totals`, with no shipping yet. The page
    picks the way to pay the same way `openingPayment(pay) ?? offered[0] ?? 'cod'` does, and
    Snapmint and Velocity stay hidden until a phone is known.
- `apps/storefront-rs/src/actions/checkout/page_plan.rs` adds `POST /rs/actions/checkout/page-plan`
  with the body `{path, marketPricing, props}`.
  - It hands back before any read, with a 501 and `x-rs-fallback`. It also hands back when Next
    says market prices are on: those prices come from the layout and are not in the props.
  - Otherwise it reads on one read-only snapshot that is always rolled back, and writes
    nothing. It reads:
    - the ways to pay (`methods::checkout_methods`, as `checkout/methods` does);
    - the discount line, for the checkout's cart and the contact captured on that cart
      (`discount_view::cart_discount_view`, as `checkout/discount` does).
  - It draws the page twice: once from Next's props, and once with its own two reads swapped
    in. It answers `{same, differs:[{field,ts,rs}], html:{same|at,ts,rs}, ...}`.
  - These parts are taken from Next's props as they are, not read again: cart, settings, look,
    text, method rules and policies (`BORROWED`).
  - It makes no gateway, courier or network call, and no key is shown. Stored keys are decrypted
    in memory only, as `checkout/methods` already does, and never leave `methods.rs`.
- `apps/storefront-rs/tools/page_parity/gen_checkout_page.tsx` and `checkout_page_stubs/`
  generate the cases. `setup.sh <dir>` copies the storefront into `<dir>` and stubs the server
  modules and `'use server'` files. Then run
  `bun --no-env-file gen-checkout-page.tsx cases.json assets.json`. This writes
  `testdata/checkout_page_cases.json` and `checkout_page/assets.json` (the icon and payment
  logo bodies).

**Next side:**

- `apps/storefront/src/lib/storefront-rs/checkout-page-shadow.ts` runs the shadow.
  `checkoutPageShadowOn()` and `shadowCheckoutPage()` ask Rust with a 3 s timeout and swallow
  every failure.
  - For a signed-in shopper it writes the `checkout-page:signed-in` row itself and sends
    nothing. Their addresses and contact never leave Next.
- `checkout-page-compare.ts` (+ test) turns Rust's answer into rows.
- `app/-s/[storeId]/checkout/page.tsx` now builds the `CheckoutForm` props once (`formProps`)
  and spreads them, so the render is unchanged. When the switch is on and the request is not a
  prefetch, `after()` sends the same object.

**Courier prices:** none are needed. At first paint the page has no PIN code, so shipping is
`null` on both sides ("Enter your PIN code to see delivery options."). The quote arrives later,
in an effect, and is step 11's concern.

## The switch

`STOREFRONT_RS_CHECKOUT_PAGE_SHADOW=1`, together with `STOREFRONT_RS_URL`, on the storefront.

- It is off by default and off everywhere. This work changed no environment variable.
- When it is off, nothing is asked and the page renders exactly as before. The only change is
  the props object being built before the JSX.

## How to run the shadow week (owner)

1. On dev, set `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW=1`. This is a storefront variable, so saving
   it restarts the storefront; do it in quiet hours.
2. Open `/checkout` and `/checkout/now` as a guest with:
   - a plain basket;
   - a basket with a discount code;
   - a basket that is COD-only and one that is over the COD limit;
   - a pre-order;
   - the store's text overrides set.
   Signed-in visits are only counted, not compared.
3. Read the log each day:
   ```sql
   select day, path, reason, hits from rust_handback
   where service = 'storefront-rs' and path like 'page-plan%'
   order by day desc, hits desc;
   ```
   - `same`: both the reads and the HTML matched.
   - `differs`: see the `page-plan:methods` / `page-plan:discount` rows (`ts=… rs=…`) and the
     `page-plan:html` row (`at=<byte> ts=… rs=…`, 120 characters around where they part).
   - `checkout-page:<reason>`: a page Rust does not draw (list above).
   - `status-413`: the props were over Rust's 64 KB action body cap (a very large basket).
   - `timeout` / `unreachable` / `status-5xx`: Rust was not there.
4. After one clean week on dev, run one week on live. Then comes the owner's yes before Rust
   serves anything; that is not built.

Expected on Waimers:
- Many `checkout-page:emi-offers` rows if the EMI app is on. Its plans are not drawn yet.
- `checkout-page:signed-in` for logged-in shoppers.

## Differential review (`.claude/skills/differential-review`)

**Scope.** 13 files: 5 Rust, 4 TS, plus tools and test data. The risk is high, because the
change touches checkout and payment data, a new internal action, and the page that every
purchase goes through. The review read every changed file and its one-hop dependencies
(`askRustAction`, `forward::check`, `methods.rs`, `discount_view`, `visitor::checkout_cart_id`,
`logRow`).

- **F1 (medium, fixed):** the discount read called `cart_discount_view` without the cart's
  contact. TS `checkout/discount` passes `cartContact` (email, phone). A code limited to one
  use per customer would then have shown `differs` for every returning shopper. The read now
  takes the cart's stored email and phone.
- **F2 (medium, fixed):** a props body over the 64 KB action cap gets a 413, and
  `askRustAction` passes 413 through as an answer. The shadow would then have parsed a
  "Too large" body and logged `answer not JSON`. Non-OK answers are now cancelled and logged as
  `status-<code>`.
- **F3 (medium, fixed):** market prices come from the layout's `MarketPricingContext`, not from
  the props. Without this fix, a shopper in a market with its own currency could have been
  compared against a rupee drawing. Next now sends `marketPricing: true|false`. Rust hands back
  unless it is `false`, so a missing flag also hands back.
- **F4 (low, by design):** the plan endpoint accepts props and draws them. It is only reached
  through Next's signed forward (`forward::check`; an unsigned request only works with
  `allow_unsigned` in local runs). It returns only HTML built from what it was sent, plus the
  store's own ways to pay and discount line, which the public checkout already shows. It is
  scoped by the forwarded store id.
- **F5 (info):** signed-in shoppers' props (addresses, email, phone) are never sent; the row is
  written in Next. Guest props hold no contact at first paint. Differing rows carry at most 200
  characters of each side: way-to-pay ids, labels and fees, discount codes and amounts, HTML.
  No keys, tokens or personal data.
- **F6 (info):** the shadow runs in `after()`, so the shopper never waits on it. The props are
  serialised once per guest checkout view (usually 10–60 KB), which is the extra cost when the
  switch is on.

Checked and found no problem:
- The snapshot is always rolled back, with no write.
- `store_credit::session_shopper` only reads.
- No gateway call. When a Razorpay token refresh is due, `checkout_methods` hands back rather
  than refreshing, the same as `checkout/methods`.
- Text overrides and store names are escaped (a test case has `Tom's <Keys>`).
- No `{:?}` of keys.
- Prefetches are skipped.

## Tests

- Rust, `cargo test -- checkout_page page_plan`: 7 tests pass. These include
  `matches_react_on_every_case`, which is byte-equal on 7 of 7 cases:
  - guest Razorpay + COD;
  - code + quantity break + split name + notes;
  - account required + SMS/WhatsApp + social sign-in;
  - Buy it now pre-order + EMI hint + test mode;
  - a COD-only rule;
  - COD over the limit + `pay=snapmint` + text overrides + `+44` + round corners;
  - no way to pay.
  The others are `hands_back_what_it_does_not_draw`, `opens_on_the_way_to_pay_the_page_offers`,
  `every_icon_and_logo_is_there`, and 3 `page_plan` unit tests.
- Full crate: `test result: ok. 498 passed; 0 failed; 6 ignored`.
- TS: `tsc --noEmit` on apps/storefront is clean (TypeScript 7), and
  `checkout-page-compare.test.ts` passes 5 of 5 (vitest). Both ran in the installed `wt-tsc`
  copy.

Not verified:
- No run against a database: the plan's two reads were not tried on real rows.
- No dev server, so the `after()` path was not run end to end.
- The parity cases are generated, not captured from a live store.

## Left for step 11

- Draw what is handed back now, most-hit first once the shadow log shows the counts. This is
  likely the EMI app's plans (`emi-offers`), then signed-in shoppers with saved addresses, then
  `returned`, `phone-code`, deposits and store credit.
- The steps after first paint: PIN code → courier quote (stored or zone rates only; a live
  courier quote stays in TS), address checks, GST, and the Pay button unlocking. These happen
  in client effects today, so they are action work rather than page HTML.
- Read cart, settings and look in Rust instead of borrowing them from Next's props. This is
  needed before Rust can serve the page itself.
- Market prices: draw with `MarketPricing` (needs the layout's market read in Rust).
- The 64 KB action body cap: raise it for `checkout/page-plan`, or send less, if `status-413`
  shows up.
- A DB parity test for `checkout/page-plan`, like `tools/actions_parity/pay.parity.test.ts`.

## Step 10b: EMI offers and signed-in shoppers (branch `agent-step10b`)

The two most common Waimers hand-backs, `emi-offers` and `signed-in`, are now drawn by Rust.
The switch is unchanged: `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW`, off.

What Rust draws now:
- **The EMI app's plans line** (`emiOffers`). `checkout_page/offers.rs` reads the
  `EmiOffersConfig` into the product page's `Emi`. The payment step then shows `emi::line`
  under the ways to pay. It shows only when one of them is an EMI way to pay (Razorpay,
  Cashfree, Snapmint or Velocity) and is not blocked, and cards do not cover the order. The
  summary's monthly amount is `emi::cheapest_monthly` (`emiOfferFor(...).monthlyPaise`). If
  the config has a shape Rust is unsure of, it hands back `checkout-page:emi-shape`.
- **A signed-in shopper's first paint** (`checkout_page/signed_in.rs`):
  - The form is filled from the account and the first saved address (`prefillCheckout`). It
    is checked as `checkoutFieldErrors` checks it, with the PIN code prefix → state table
    ported.
  - The page opens on the first step that is not done. A link's `?step=` wins when the steps
    before it are done (`resolveStep`). Shipping is never done at first paint.
  - Drawn with it: the done steps in the stepper, "Back to …", the review rows, and the contact
    panel ("Signed in as …", phone, email, opt-ins).
  - Saved addresses show as cards with "Add new address". With none, the prefilled fields show
    with "Save this address as".
  - Also drawn: "Dates shown are for …" and the Continue buttons.
  - Lenders show once the phone is a 10-digit Indian mobile. They are marked
    `blocked: "amount"` outside Snapmint's limits or the method's own limits, as
    `useLenderVisibility` does before any lender answers.
- **The phone picker** is a `lazy` component in a Suspense boundary. Next's stream
  (`renderToReadableStream`, default progressive chunk size) *outlines* it even when it is
  loaded:
  - In place: `<!--$?--><template id="B:0"></template><input … aria-busy>`.
  - After the page: the picker in `<div hidden id="S:0">…</div>`, with React's swap scripts.
  - Rust draws the fallback in `main_html` and the segment in `checkout_page::segments`. The
    parity test splits React's stream the same way; React's scripts are not compared.

Hand-backs added: `checkout-page:payment-step` (signed in and opening on Payment: the pay
button, agreement and pay note are not drawn yet), `checkout-page:phone` (a saved number that
is not empty or ten digits, as the picker would format it), `checkout-page:emi-shape`. A
signed-in account or address in an unexpected shape is `checkout-page:shape`.
`checkout-page:signed-in` and `checkout-page:emi-offers` are gone.

Privacy:
- Next now sends a signed-in shopper's props, with their account and saved addresses, in the
  same signed `askRustAction` call. It also sends the page's `step`. Nothing logs the body.
- On a signed-in page, Rust cuts the HTML snippets in its answer down to tag and attribute
  names (`page_plan::masked`).
- Next's row drops them anyway: `pageRows({ private: true })` writes `page-plan:html` as
  `at=N ts=* rs=*`, the same as place-shadow's `PRIVATE_FIELDS`.
- The `methods` and `discount` rows are unchanged. They hold no shopper details.
- `BORROWED` now also names `emiOffers`, `customer` and `addresses`.

Parity cases: 19. These are the first 7, unchanged, plus 12 new ones:
- 5 EMI cases: Razorpay estimate with No Cost months; several providers with their own terms;
  Velocity only with Cashfree; below the minimum; COD-only, which shows the summary line but
  no plans line.
- 7 signed-in cases: no address with order sharing; no phone with split name; phone only with
  a default address; many addresses with lenders, one blocked by amount; a saved address with
  a short PIN code and no city; `?step=address`; `/checkout/now` with `?step=delivery&pay=snapmint` and COD
  blocked for the PIN code.

The generator now renders with `renderToReadableStream`. It writes the India flag into
`assets.json` (`phoneFlag`) and uses the real `EmiOffersBlock` and phone picker (the
`never.tsx` stub is gone).

Tests (10b):
- `cargo test checkout`: 96 passed. This includes all 19 parity cases,
  `hands_back_a_signed_in_shopper_sent_to_payment`, `keeps_the_shopper_out_of_a_signed_in_row`
  and the unit tests in `offers.rs` and `signed_in.rs`.
- Full crate: `test result: ok. 545 passed; 0 failed; 6 ignored`.
- TS: `tsc --noEmit` on apps/storefront is clean. `checkout-page-compare.test.ts` passes 6 of 6.

Not verified (10b):
- React numbers the boundary `B:0`/`S:0` only when it is the first out-of-order boundary on
  the page. Next's layout (a `loading.tsx`, other Suspense parts) may shift the number; the
  parity cases render `CheckoutForm` alone. Any such difference would show up in the shadow
  log only as a segment mismatch. Next's final HTML is not compared at all: Rust compares
  against its own drawing from Next's props.
- Phone shapes other than empty and ten digits (a leading 0, 91 or +) hand back rather than
  being checked against `react-phone-number-input`.
- No DB run, no dev server, no live page.

Still handed back: the payment step for signed-in shoppers, `returned`, `phone-code`, store
credit, deposits, abroad and market prices, sign-in options beyond the defaults, and a guest
with addresses.
