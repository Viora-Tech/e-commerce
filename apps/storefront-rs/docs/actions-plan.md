# Shopper actions in Rust (plan part 2)

Status 24 Dec 2026 (evening): cart writes, Quantity breaks adds, the discount engine with code
apply and `markDisplaced`, the attribution / visitor cookies on adds, Buy it now and checkout
session carts, and the checkout steps before the order (contact capture, GST preview, gift card
check, store credit balance, the checkout summary with payment fees, and the Delivery options
engine as pure code) are ported and checked against the TypeScript core, and so is the
delivery quote itself (zone rates, cart parcels, cached courier answers, the Redis snapshot)
for one-parcel carts whose couriers have a fresh cached answer. Since 29 Dec (branch
`rs-checkout`) the quote also asks couriers live (the 10 domestic adapters, deadlines, breaker,
health records, cache writes) and prices carts split by location and by product rules; the ways
to pay (`storeCheckoutMethods`) and the summary's discount line (`cartDiscountView`) have routes
too, and since 29 Dec evening (branch `rs-parity`) all four are checked against TS on the test
database, and the discount line carries the Quantity breaks parts (gift reminders, tier nudges,
line chips, the app's switches). Placing orders is NOT ported. Payment gateway webhooks (Razorpay incl. UPI QR, Velocity, Cashfree,
Decentro; Snapmint checked then handed over) and courier tracking webhooks are ported with their
database effects (see "Webhooks" below). Everything here is **off** unless
`STOREFRONT_RS_ACTIONS=cart` is set: then Next asks Rust first for the theme cart actions
(`cart-add`, `break-add`, `buy-now`, `break-buy-now`, `/cart.js`) and, since 29 Dec, for the
cart's server actions `addLineAction` and `setQuantityAction` (`lib/storefront-rs/cart.ts`
`cartLineFromRust`), keeping its own code as the fallback. Inbox cart lines (`wc_chat`) are done
by Rust (`chat.rs`, 29 Dec).

Code: `src/actions/` (`mod.rs` routes, `cart.rs`, `deals.rs`, `preorder.rs`, `tier.rs`,
`discounts.rs`, `visitor.rs`, `chat.rs` (Inbox cart lines), `checkout/` (`mod.rs`, `gst.rs`, `summary.rs`, `store_credit.rs`),
`delivery/` (the Delivery options engine), `webhooks.rs`, `db.rs` write
transaction). Harness: `tools/actions_parity/`.

## What is ported

| Rust route | Next counterpart | Notes |
| --- | --- | --- |
| `POST /rs/actions/cart/add-line` `{variantId, quantity}` | `addLineAction` (`lib/cart-actions.ts`) + `addToOwnCart` | `{}` or `{error}` in the shopper's words (English and Hindi via `x-market-locale`), 500 where Next throws; with `wc_chat` the Inbox cart line after it (`chat.rs`) |
| `POST /rs/actions/cart/set-quantity` `{lineId, quantity}` | `setQuantityAction` | Deal gifts and add-ons: fixed quantity, removed gift remembered (`forgetDealGift`); with `wc_chat` the line is read first (its own `getCart`) and Inbox gets a `quantity` / `remove` line |
| `POST /rs/actions/discount/apply` `{code}` | `applyDiscountAction` (`lib/discount-actions.ts`) → `checkDiscountCode` + `setCartDiscountCode` | `{ok:true}` / `{ok:false, reason}`; 20 tries per IP and per cart in 10 minutes (in memory per process; Next counts in Dragonfly); theme editor (`x-theme-design-mode`) falls back |
| `POST /rs/actions/discount/remove` | `removeDiscountAction` | On the checkout's cart (`checkoutCartId`: `wc_buy_now`, signed `wc_checkout`, `wc_cart`) |
| `POST /rs/actions/checkout/contact` `{email?, phone?, name?}` | `captureContactAction` → `captureCartContact` | Trimmed, email lower-cased, blanks to null, open carts only; 500 for a field that is not text |
| `POST /rs/actions/checkout/gift-card` `{code}` | `checkGiftCardAction` → `findRedeemableGiftCard` | `{ok:true, card:{code, lastCharacters, balancePaise}}` or `{ok:false, reason}` (`not_found`, `disabled`, `expired` by the store's own date, `empty`, `not_allowed`, `rate_limited` at 10 a minute per IP) |
| `POST /rs/actions/checkout/store-credit` `{}` | checkout page `storeCreditOf(...).balancePaise` | `{balancePaise}` for the `wc_customer` session's shopper (`customerForSession`: expired, erased, no email or phone → 0) less dated credit past its day not swept yet (`spendableStoreCredit`, ledger replayed soonest-expiry first); guest 0 |
| `POST /rs/actions/checkout/summary` `{...checkoutTotals input}` | `checkoutTotals` (storefront `lib/checkout-preview.ts`) | The summary as one answer: ways to pay in order, hidden methods, payment fee / discount per method (a rate's own COD fee replaces the store's), COD shipping price, gift cards then store credit, deposits, COD decision and note, minimum order shortfall, money text in en-IN |
| (engine, no route yet) `actions::delivery::resolve`, `parcels::resolve_parcels`, `shown_prices` | `resolveDeliveryOptions`, `resolveParcelDeliveries`, `shownPrices` (core `shipping/delivery-options`) | Route rules and rule pool, pick strategies (forced, default route, cheapest, fastest, ties, prefer carrier, direct within), rule prices (option / free / fixed, per courier, free above, packing), insurance (Delhivery Protect, route %, courier insurance tables), COD included / separate, courier list cards, split parcels, hide express not faster, backup option, delivery dates (cut-off, time zone, working days, holidays) |
| `POST /rs/actions/checkout/delivery-facts` `{pincode, stateCode, countryCode?}` (check route) | `activeDeliveryConfig`, `quoteCartShipping`, `toShippingPolicy`, `cartLineKeys` + `cartKeyOf`, `cartParcelFor`, `cartItemFacts` | `checkout/delivery_db.rs`, `checkout/zone.rs`, `zodish.rs` (zod v4 parsing with JS key order and `JSON.stringify` for the config `version`): options / rules / route settings / Protect / layout, zone rates by profile (state, PIN rules, rest of India, abroad, world, markets, bands, free above, COD fee, local delivery and pickup, free-shipping codes), boxes and volumetric weight |
| `POST /rs/actions/checkout/delivery-quote` `{pincode, stateCode, insure?, quoteId?}` | `checkoutDelivery` (storefront `lib/delivery-options.ts`) | `checkout/quote.rs`: active domestic couriers (installed app or demo courier, secrets opened, `validateConfig`), fresh cached answers (`deliveryQuoteKey`, under 6 h), the engine, the snapshot `{shipping}:delivery-snapshot:<store>:<quote>` (30 min, `shown` kept on a repeat ask), hourly quote / backup counters, the answer `{zone, delivery}`. Redis client: `actions/redis.rs`. Since 29 Dec: couriers asked live (`checkout/live.rs`, `gatherProviderAnswers`: 800 ms / 3,000 ms cold deadline, the breaker, health list and hourly counters, `{at, answer}` written back for 7 days) through api-rs's adapter ports copied to `src/couriers/` (real HTTP only outside tests; `STOREFRONT_RS_COURIER_FAKE` points them at the fake), carts split by location (`checkout/split.rs`: `previewCartParcels` routing, `cartDeliveryParcels`, `quoteParcelDeliveries`) and by product rules (`ruleSplitter`), parcel dates and `parcels` in the answer and snapshot (see "Falls back") |
| `POST /rs/actions/checkout/methods` `{currency?}` | `storeCheckoutMethods` (storefront `lib/payments.ts`) | `checkout/methods.rs` + `checkout/pay_settings.rs` (the full `parsePaymentSettings` schema, copied from api-rs): installed gateways, secrets opened, each factory's `validateConfig`, switched-off gateways, the manual rows (`manualConfigForCheckout`, `manualRowReady`), `providersForBuyer`, `hiddenGateways` in the cool-down, `methodsForGateway` routing, adjustments, test mode, Velocity's order limits, `methodsAbroad` (cards + PayPal, the bank account in the market's currency) |
| `POST /rs/actions/checkout/discount` `{contact?: {email, phone}}` | `cartDiscountView` (storefront `lib/discount-view.ts`) | `checkout/discount_view.rs`: signed-in shopper (`customerForSession`), contact-aware resolve then the signed-in-only resolve, `codeRejected`, label (code + the deals it adds up with) / code / amount / free shipping, and the Quantity breaks parts: `cartGiftNeeds` (`deals.rs`), `tierNudges` (`discounts.rs`, now in `Resolved.nudges`), `breaksSettings` (`cartChip`, `cartNudge`), `cartNudge` and `cartLineBreaks` on the cart's lines as `getCart` shows them (`tier::cart_lines_view`, read without re-pricing: the page read the cart first) |
| `POST /rs/actions/checkout/place-plan` `{...placeOrder input}` | `placeOrder` (core `order/place-order*.ts`), shadow only | `checkout/place_plan.rs`: writes nothing (one `repeatable read read only` snapshot, rolled back). Answers the order, lines, parcels, draft decision, payment attempt, outbox event types and system notes TS would write, or `{refused: {code, detail}}` with TS's error code. Next asks it only with `STOREFRONT_RS_PLACE_SHADOW=1`, just before placing, and logs differences to `rust_handback` (`place-plan:<field>`). Steps covered: see docs/handoff/changes/2026-12-29-rust-place-order-shadow.md |
| `POST /rs/actions/checkout/place-decision` `{...placeOrder input}` | the Pay press: `lockCartOrReplay` / `orderAwaitingAnotherMethod` + `placeOrder`, shadow only | `checkout/place_decision.rs` (step 11): read only (one snapshot, rolled back). Answers `replay` (the cart's order, whether its gateway would start), or place_plan.rs's answer as a decision: `order` / `draft` with money, way to pay, draft reuse and the attempt the gateway starts with, or `refused` with `{code, sub, amountPaise}`. A rewrite with another way to pay and every place-plan hand-back answer 501. Next asks it only with `STOREFRONT_RS_PLACE_ORDER_SHADOW=1` and logs `place-order` rows after TS placed, replayed or refused. See docs/handoff/changes/2027-01-03-rs-checkout-step-11.md |
| `POST /rs/actions/checkout/place` `{...placeOrder input, deliveryEstimates}` | `placeOrder` (core `order/place-order*.ts`), WRITES | `checkout/place_write.rs`: one read committed write transaction (cart `for update`, re-price, stock rows locked, `place_facts` = place_plan.rs maths on the same transaction, holds + stock events, customer + consent, number, order, lines, courier note, parcels, discount uses, payment attempt 1, `recompute`, cart converted). `{placed}` committed / `{refused}` or 501 nothing written. Next asks it only with `STOREFRONT_RS_PLACE=1` (`lib/storefront-rs/place-write.ts`, rule in `place-rule.ts`); the gateway is still started by Next (`payPlacedOrder`). See docs/handoff/changes/2026-12-30-rust-place-order-write.md |
| `POST /rs/actions/checkout/gst` `{totalPaise, reductionPaise, stateCode}` | `checkoutGstAction` → `previewCartGst` | Per-line rates (variant, product, store), untaxed and gift card lines at 0, composition scheme, CGST/SGST vs IGST from the store address state; 60 a minute per IP |
| `POST /rs/actions/quantity-breaks/add` | `addBreakAction` (`lib/quantity-break-actions.ts`) | `tierLines`, `addTierToCart` (all lines or none, `assertTierInStock`), `addDealExtras`, the Quantity breaks refusal words |
| `POST /rs/actions/theme/cart-add` | `theme-actions/cart-add` (imported theme's `/cart/add(.js)`) | JSON or form, numeric theme ids (`resolveThemeVariantId`), Shopify's 422 shape, 303 + `wc_cart_refused` cookie for forms |
| `GET /rs/actions/theme/cart` | `theme-actions/cart` (`/cart.js`) | Count and total in the market's hundredths |
| `POST /rs/actions/theme/break-add` | `theme-actions/break-add` (plain product page's tier cards) | Same as `quantity-breaks/add` |
| `POST /rs/actions/theme/buy-now` `{id, quantity, pay?}` | `theme-actions/buy-now` → `openBuyNow` (`lib/buy-now.ts`) | `buy_now.rs`: `createBuyNowCart` (the open cart lends tracking, attribution, visitor, customer, country), A/B + Search & discovery notes, then `{href}`: `/checkout/now` + `wc_buy_now` cookie (and the market folder's copy), or the branded origin's signed hand-off (`CHECKOUT_SUBDOMAIN`, `STOREFRONT_URL`); 422 `{status, description}` on a refusal (29 Dec) |
| `POST /rs/actions/theme/break-buy-now` | `theme-actions/break-buy-now` → `buyBreakNowAction` | `tierLines`, the new cart with the tier (`assertTierInStock`) and its gift / add-ons; `{href}` or `{error}` in the Quantity breaks words (29 Dec) |
| `POST /rs/actions/webhooks/payments/<provider>/<store>` | worker `POST /webhooks/payments/:provider/:storeId` → `handlePaymentWebhook` | See "Webhooks" below (`src/actions/webhooks_pay/`) |
| `POST /rs/actions/webhooks/shipments/<courier>/<store>`, `.../shipments/c/<code>/<store>` | worker `POST /webhooks/shipments/...` → `handleShipmentWebhook` | See "Webhooks" below (`webhooks_pay/courier.rs`) |

The core rules under these, in `cart.rs`/`preorder.rs`/`deals.rs`/`tier.rs`, follow
`packages/core/src/cart/cart.ts` (`addToCart`, `setLineQuantity`), `cart/cart-room.ts`
(free stock, pre-order caps from the home selling location, cart limit room, mixed-cart rule),
`cart/reprice.ts` (plain, campaign and deal re-price, **written back** the way `getCart` writes
it on every read of an open cart), `preorder/cart-line-terms.ts`, `preorder/settings.ts`
(`enabled` and `limit`), `quantity-breaks/extras-cart.ts` (the fixed #1901 behaviour) and
`quantity-breaks/cart.ts` / `product-deal.ts`.

`discounts.rs` is the discount engine as TS uses it: `evaluateDiscount` (order, products,
shipping, buy X get Y, combos, gift, quantity tiers incl. per-product amounts and goals),
`combineDiscounts` (stacking, best of the rest, tiered parts), `checkDiscountCode` (status,
dates, usage limit and per customer, first order, customers only, minimums),
`resolveCartDiscount`, `dealArmRules`. JS number rules are kept (`Math.round`, stable sorts,
insertion order). `deals.rs` now runs `markDisplaced` with it: a code whose outcome leaves a deal
out drops that deal's gift, prices its add-ons at list price and does not re-add picks.
`visitor.rs` reads `wc_attr` + `wc_ref` (`readAttribution`, kept newer ad click on merge),
`wc_vid` with the analytics consent check (`analyticsAllowed`: region, `wc_consent`, banner
version), writes `setCartAttribution` / `setCartVisitor` on a new cart and Search & discovery
"added after a click" (`recordDiscoveryAdd`), and finds the checkout's cart (`checkoutCartId`,
HMAC-checked session token). Ids are made in SQL with `newIdSql` (uuid v7).
Every write runs in one transaction with `app.store_id` set (row-level security), committed on
success and rolled back on any refusal, like a throw inside `inStore`.

There is no "cart note / attributes" write to port: the cart table has no note or attributes,
and Next answers a theme's `/cart/change.js`, `/cart/update.js`, `/cart/clear.js` by sending the
shopper to the cart page (`lib/liquid-shim.ts`), so there is no JSON API behind them either.

## Parity numbers

`tools/actions_parity/cart.parity.test.ts` seeds a fresh store in the **test** database
(`commerce_test_rsactions_w1`, via the TS test helpers), starts the Rust binary on port 4630 with
that database URL, and replays the same actions through the TS core and through Rust on two carts
of the same fixture, step by step. After each step both answers and both carts' rows (cart head:
status, code, market, visitor, deal gifts, email; every line: variant, quantity, unit price,
pre-order, campaign, sale-ended price, deal mark) must be equal.

- **Cart + Quantity breaks: 70 steps, 388 rows, 0 mismatches** (12 scenarios: adds/merges, cart
  limit across variants, quantity clamps, sold out / hidden / unpriced / not launched / unknown,
  pre-order limit, campaign from stock then discounted pre-order, mixed-cart block, paused
  campaign, price rise and drop re-price, gift card, deal gift + add-on removal, gift returning
  at its tier, discount removal, theme `/cart/add` JSON and form, tier add with gift/add-on,
  repeat, wrong counts, cart limit inside a tier, sold-out and full pre-order tiers).
  Now **71 steps, 394 rows**: the old "code beside a deal answers 501" step is a compared step.
- **Discount engine, random cases: 52,395 answers, 0 mismatches** (`cargo test actions` reads
  `discount-cases.json` made by `gen_discounts.ts` from the TS evaluator: 15,000 seeded random
  carts, rules of every type and contexts; per rule `evaluateDiscount` and the `combineDiscounts`
  pick. The JSON is not committed (34 MB); re-make it with `bun gen_discounts.ts [count]`, or point `DISCOUNT_CASES` at a copy elsewhere; without it the test skips).
- **Discounts + cookies on the database: 61 steps, 346 rows, 0 mismatches**
  (`discount.parity.test.ts`): every code kind and refusal incl. the 21st try, Buy it now cart and
  signed checkout session (forged one refused), `markDisplaced` (displacing code, removal brings
  the gift back, combining code keeps the deal, customer-only code for another email / the right
  email / disabled), attribution touch / referral / paid touch newer than referral / junk / bad
  channel, visitor id open region / said no / EU no answer / EU yes / not a UUID, discovery adds.
- **Delivery options engine: 11,000 generated cases, 0 mismatches** (`cargo test delivery`,
  cases from `tools/actions_parity/gen_delivery.ts`, run by the TS engine itself; seeds 20261224
  (3,000) and 7 (8,000)): 5,400+ cases with options, 4,600 courier list cards, 11,500 shown
  prices, split parcels, backup options, forced routes. A corrupted case file is caught (3/3).
- **Delivery quote, database side: 297 steps, 0 mismatches** (`delivery.parity.test.ts`):
  13 carts x 10 destinations on a store with 3 profiles, 8 zones, 4 locations, a Gulf market and
  3 codes, plus no-markets / no-zones / broken settings; 151 configs (150 seeded random rounds of
  options, rules, route settings, Protect and layout rows), 266 options, 61 rules.
- **Whole delivery quote: 28 steps, 0 mismatches** (`delivery-quote.parity.test.ts`, the
  storefront's own `checkoutDelivery` vs the Rust route, same faked courier answers in the local
  Dragonfly for both): 24 answers + 24 snapshots + 24 counter steps equal (app off, 3 carts x 2
  states, insurance tick and untick reusing the quote, a courier not serving the PIN, courier
  list layout with a Fixed price rule and a pinned default route), 4 hand-backs checked (courier
  not cached, stale answer, rules sharing no courier, two locations). Test keys deleted after.
  29 Dec: those hand-backs are gone (Rust asks live and splits); the file now runs both sides
  against the local courier fakes and compares "two locations, stock at one" instead, and
  `delivery-live.parity.test.ts` covers live answers, failures, the breaker, stale answers and
  split carts. **Run 29 Dec evening (`rs-parity`): delivery-quote 25 steps (25 answers, 25
  snapshots, 25 counter steps), 0 mismatches; delivery-live 19 steps (19 answers, snapshots,
  courier cache / health states and courier request lists), 165 live answers, 12 parcels,
  0 mismatches.** Fixed on the way: the fake-courier dynamic import, a guard so no courier or
  gateway call leaves the machine (`no-real-couriers.setup.ts`, see "Real courier calls" in
  docs/handoff/changes/2026-12-29-rust-checkout-parity.md), Ekart now shares one login between
  concurrent calls as TS does (`couriers/ekart.rs`), and the request lists count each courier
  login once and sort key-order free (Shiprocket's login count is timing on both sides).
- **Ways to pay: 28 cases, 26 answers equal (38 rows), 2 hand-backs checked, 0 mismatches**
  (`pay-methods.parity.test.ts`, 29 Dec): `storeCheckoutMethods` vs `checkout/methods` on no
  settings, COD, the shop's own UPI / bank rows (row off, not ready, bad UPI id), Razorpay test /
  live sealed keys, refused keys, app not installed, switched off, two gateways with a method row
  and routing (and one taking none), the EMI switch, UPI confirmed automatically, Decentro,
  Snapmint, Velocity limits (and the wrong way round, and test keys: staff only), a gateway hidden
  in its cool-down, markets abroad (USD with PayPal and the bank account, GBP without one,
  transfers only), INR asked for, a broken settings row; Rust hands back for a token renewal and
  a key check due (TS would call the gateway, so TS is not run there).
- **Discount line: 28 steps, 0 mismatches** (`discount-view.parity.test.ts`, 29 Dec): the
  storefront's own `cartDiscountView` (request-scoped pieces stood in) vs `checkout/discount`:
  empty and plain carts, tier 1 at 0% with a nudge, 10% / 15% chips (8 answers with chips),
  per-product and "together" deals, stock too low for the next tier, a gift at tier 3 then the
  cart dropping below it (gift reminders, 3 answers), codes that do not combine / add up ("SAVE10
  + Bundle") / are unknown, a customers-only code for a guest, the customer, another contact,
  signed in, signed in with another contact, a product code beside the deal (no nudge), chips
  off, nudge off, a broken switch, the app uninstalled. 21 answers carry a nudge.
- **placeOrder plan: 40 steps, 23 orders compared field by field, 0 mismatches**
  (`place.parity.test.ts`, 29 Dec): Rust's `checkout/place-plan` first, then core `placeOrder`
  with fake gateways on the same cart, then the storefront's own `comparePlacePlan`
  (`lib/storefront-rs/place-compare.ts`) on what TS wrote. COD, online and transfer drafts, the
  same items again (draft written again), COD closing the shopper's draft, two locations (23
  parcels), inter-state and composition GST, untaxed lines, courier request, COD fee and prepaid
  discount, zone rates with a picked rate, codes (typed, on the cart, unknown), duplicates with and
  without "order again", the hourly unpaid cap; 14 refusals with the same error code
  (OUT_OF_STOCK, CHECKOUT_RULE x6, DUPLICATE_CHECKOUT, TOTAL_WENT_UP, SHIPPING_RATE_UNAVAILABLE,
  SHIPPING_UNAVAILABLE, DISCOUNT_CODE_REFUSED, PAYMENT_METHOD_HIDDEN, TOO_MANY_UNPAID_CHECKOUTS);
  3 expected hand-backs (gift card spent, address abroad, pre-order line).
- **Checkout summary: 20,000 generated cases, 0 mismatches** (`cargo test checkout_totals`,
  cases from `gen_summary.ts` run from `apps/storefront`): all 8 COD note branches, 2,700 with a
  payment fee / discount, 2,700 with store credit, 5,000 fully covered, 11,500 switched method.
- **Checkout steps: 181 steps, 287 rows, 0 mismatches** (`checkout.parity.test.ts`): contact
  trims, blanks, non-text field, converted cart, Buy it now cart; GST with mixed rates, untaxed
  and gift card lines, 7 state spellings, discount spread, shipping on top, rounding halves,
  negative / junk input, 40 seeded random totals, composition on and broken, store rate 12 and 0,
  bad store PIN, state by name, no address, empty cart, the 61st call in a minute; gift card codes
  typed with spaces / dashes / lower case / an accent, too short, unknown, another store's,
  expiring today, expired yesterday and years ago, disabled, empty, used up, one use left, a
  code that is not text, the 11th check in a minute.
- **Webhooks** (details in the Webhooks section): 90 payment parse cases, 6 secret blobs, 311
  courier cases (configs, calls, stored settings) equal; DB parity 27 payment scenarios (48 posts,
  875 rows) and 10 courier scenarios (21 posts, 34 rows), 0 different.
- **Inbox cart lines: 24 steps, 168 rows, 266 messages, 94 published events, 0 mismatches,
  0 fallbacks** (`chat.parity.test.ts`, 29 Dec): each side its own chat token, customer, session
  and conversations; answers, cart lines, conversations (seeded times exact to the microsecond,
  so the merge's millisecond `greatest` is checked) and messages, plus the exact text each side
  PUBLISHed on the local Dragonfly (key order included). Guest adds / repeats / quantity 0 /
  quantity / removal / negative / a vanished line / sold out, theme `/cart/add.js` with two lines
  and with a refusal, a tier add with the cookie (no line), never chatted, only closed and
  blocked threads, short and empty cookies, signed in with a guest open + closed + blocked thread
  and an open customer thread (merge: messages moved, client ids dropped, unread summed, the
  guest thread deleted, the rest joined), signed in with only a guest thread, the latest thread
  closed (events name it) or blocked (no shopper event), an erased shopper.
- Rust unit tests: `cargo test` 262 (incl. the discount and webhook case files).

Run:

```
cargo build -j 2   # with your CARGO_TARGET_DIR
RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx vitest run --maxWorkers=1 \
  --config apps/storefront-rs/tools/actions_parity/vitest.config.mts
# optional: RS_PARITY_OUT=<file> writes every step's two answers and a tally line
bun apps/storefront-rs/tools/actions_parity/gen_webhooks.ts   # re-make the payment webhook + secret cases
bun apps/storefront-rs/tools/actions_parity/gen_courier.ts    # re-make the courier cases
```

## Webhooks (payments and couriers)

Code: `src/actions/webhooks_pay/` (`mod.rs` payment route, `providers.rs` which gateway and its
keys, `secrets.rs` AES-GCM `decryptSecret` v1/v2 with the key ring, `gw.rs` Cashfree / Decentro /
Snapmint parsing, `apply.rs` `applyPaymentStatus` + recompute + charges + refunds, `courier.rs`
the courier route) and `webhooks.rs` (Razorpay, Velocity parsing). Declared from `main.rs`.

Payment route, same answers as the worker: finds the store's started gateway like
`resolveStartedPaymentProviders` (installed apps, enabled, switched off but keyed, `credentialsFrom`
for UPI QR, `webhookId` aliases), checks the gateway's signature, stores the event in
`payment_event` (dedupe), then in a savepoint: captured / authorized / failed (forward-only status,
attempt by reference or idempotency key, amount check in the shopper's currency, refund-needed
rules, the taken-over and late-return notes, COD paid online, deposit balance, held store credit,
`recomputeOrderStatuses` with `order.paid` / `order.placed` / `order.fulfilled` outbox rows),
gateway charges and fee detail, refunds (ours processed / failed, a dashboard refund recorded with
its note and `refund.created`, capped at what is left), and the app's "Took a payment" activity.
A failing step marks the event failed and answers 500, as the worker does.

Courier route: finds the connected courier (full shipping settings schema, each courier's
`validateConfig`, switched-off couriers too), each courier's `parseWebhook` (Delhivery,
Shiprocket, Shipway incl. `?token=`, Ekart, Shadowfax, Xpressbees; others refused as in TS),
dedupe in `shipment_webhook_event`, "no matching shipment" for a waybill we do not hold.

Hands over (501 + `x-rs-fallback`, nothing written): a capture that converts a checkout draft
(drafts are on by default, so this is most live captures), imported orders, orders with a
replacement link, every Snapmint captured/failed (its status API confirm), and a courier call
naming a waybill we hold (tracking is re-read from the courier's API).

Known gaps: rate limits are per Rust process; the payment settings parse checks only
`enabled` / `providers` / `inactive` (not every other zod rule); a failed event keeps Postgres'
message where TS keeps drizzle's wrapped text; JSON with lone surrogates.

## Falls back to Next (501 + `x-rs-fallback`)

A request whose effects reach beyond what is ported answers 501 so the caller lets Next do it:

- A `wc_chat` cookie Rust cannot read exactly like Next's cookie jar (sent twice, a bare name,
  `%` escapes, odd bytes). A normal chat cookie is done here since 29 Dec (`chat.rs`: the chat
  identity, `mergeGuestConversation`, `postCartEvent`, the realtime events). Since 29 Dec `wc_ab=1` is
  done here: the add counts for the rollouts the visitor is in (`noteAbAddToCart`: running tests,
  `measuredVisitor` with the bot check, `recordAbAddToCart`, after the commit, failures logged).
- A discount limited to customer segments for a known customer (segment rules not ported).
- A cookie value Rust cannot read exactly like Next (JSON with `\u` escapes or exponents in
  `wc_attr`, a date `new Date()` reads but RFC 3339 does not, a slice through a surrogate pair).
- Delivery quote (since 29 Dec): an active courier Rust does not know or whose saved settings do
  not make an adapter (`courier not ported`); an adapter answer the port cannot read within the
  deadline (`courier answer not read`; rate calls are read only, so Next simply asks again); no
  location ships online orders and none is the default (TS would create one); a snapshot parcel
  that is not variant ids; a delivery date that is not a calendar date. No Redis: everything.
- Ways to pay (`checkout/methods`): a Razorpay OAuth token due for renewal (TS calls Razorpay and
  saves the new token), an unhealthy gateway whose key re-check is due (TS claims it and calls
  the gateway), a stored key no secret opens, a staff-only sandbox (Velocity on test keys) on
  while the `wc_staff_as` marker is set (staff or not is decided by Next).
- Discount line (`checkout/discount`): a rule limited to customer segments for a known shopper
  (the engine's segment rules, as everywhere). Quantity breaks carts are answered (29 Dec).
- Discount apply from the theme editor (`x-theme-design-mode: 1`, the editor's sample cart).
- Place plan (`checkout/place-plan`): gift cards or store credit spent, an address abroad, gift
  card or pre-order lines, the delivery options app with a delivery choice, a buyer GSTIN, the
  cod-rto app installed (risk check), a market in another currency, no shipping location, a
  discount limited to segments, and a cart already converted ("replay or rewrite": TS placed
  first).

Also not done by Rust after an add (Next does it with `after()` / `revalidatePath`): page cache
revalidation is not needed for Rust, but Next's cached cart pages would need the same
`revalidatePath` if Rust takes the writes while Next still draws the cart.

Known small gaps: `parseCheckoutSettings` falls back to defaults (no cart limit) when ANY
checkout setting is invalid; Rust checks only the cart limit's own shape. `Number()` of a hex
theme id (`0x1A`) is not read as a number. Lines added in the same millisecond may order
differently (uuid v7 random tail), which only matters for which of two identical gift lines a
deal keeps.

## Not ported (in order of what to do next)

1. **Leftovers of the cookie work**: discount segments. Rollout A/B add-to-cart, Buy it now
   (plain and tier) and Inbox chat cart lines are done (29 Dec). 1 day.
2. **Checkout steps left**: live courier calls, split carts, the ways to pay and the discount line
   (with its Quantity breaks parts) are ported and pass TS-vs-Rust parity (29 Dec, branches
   `rs-checkout` + `rs-parity`; docs/handoff/changes/2026-12-29-rust-checkout-parity.md). Next
   now asks `checkout/methods` and `checkout/discount` first when `STOREFRONT_RS_ACTIONS` names
   `checkout` (branch `rs-place`, 29 Dec). Done.
3. **placeOrder end to end** (`order/place-order*.ts` and its workflow steps: cart lock and
   replay, market enforcement, duplicate checks, COD risk, routing and stock reservation across
   locations, order and line rows, parcels, tenders, payment attempt, outbox events,
   `recomputeOrderStatuses`). Money and stock: do it last, shadowed (Rust computes, TS writes,
   compare) before Rust writes. **Shadow started 29 Dec** (branch `rs-place`,
   docs/handoff/changes/2026-12-29-rust-place-order-shadow.md): the plan covers the steps listed
   there and hands back the rest. Left: the hand-back cases above, re-pricing stale cart lines,
   keepAdClick, the customer row, order number, discount uses, stock events and order.paid for
   zero totals, a few weeks of shadow logs on live, then the writes. 2-4 weeks.
4. **Webhook leftovers** (routes, effects, all gateways' and couriers' parsing are done):
   checkout draft conversion on capture (`convertCheckoutDraft`, needs most of placeOrder's
   order rows, so after item 3), imported-order and replacement-link recompute, the Snapmint
   status API confirm and courier `track()` + `applyTracking` (both call partner APIs: port with
   faked HTTP), unpaid expiry. 1-2 weeks after item 3.

Honest total for what is left with parity at the same bar: about 7 weeks of focused work.
