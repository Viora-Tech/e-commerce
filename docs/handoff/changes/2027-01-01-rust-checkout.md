# Rust checkout: inventory, plan, and the thank-you page (1 Jan 2027)

Branch `feat/rust-checkout` (from `origin/dev` 210941a4c). Week 2 of the Rust storefront plan,
started early. Nothing here is on: the new page kind `thank-you` does nothing until it is listed
in `STOREFRONT_RS_PAGES`.

## 1. What the checkout is today (Next)

All under `apps/storefront/src/app/-s/[storeId]/checkout/` (layout: `PageStyles page:checkout`,
robots `NO_INDEX`; the store layout's `StoreChrome` keeps the theme header and footer in the page,
hidden).

| Page / route | Lines | Data it reads | Client islands | Server actions / writes | Rust today |
|---|---|---|---|---|---|
| `page.tsx` (the form) | 263 | cart, checkout draft, contact, addresses, delivery quote, methods, GST, discount view, store credit, branding | the whole form (`components/checkout/*`, 91 files): contact, address, delivery picker, pay picker, discount box, summary | `checkoutAction` → `placeOrderAndPay` (`lib/cart-actions.ts`), `captureContactAction`, `checkoutGstAction`, delivery and discount actions | the reads behind the form as actions: `actions/checkout/` contact, gst, delivery-quote (delivery_db, zone, split, live, quote), methods, discount, summary, store_credit |
| `now/page.tsx` | 6 | redirect | - | - | - |
| `pay/[number]/page.tsx` + `pay-client.tsx` | 100 + 217 | order, payment attempt, gateway session | `pay-client.tsx` opens the gateway (Razorpay / Cashfree / PhonePe / Snapmint / Velocity scripts) | `retryPaymentAction` | none |
| `thank-you/[number]/page.tsx` | 347 | order, lines, payments, gift cards, address, shipment, parcels, images, branding, app cards | summary fold-out, sticky summary, QR / confirming poller, pay forms, post-purchase offer, help panel, pixels | `retryPaymentAction`, `payOnlineAction`, `shopperPaidAction`, `checkQrPaymentAction`, `payAnotherWayAction` (`lib/payment-actions.ts`); `after()` discovery write | **this change: settled states only** |
| `balance/[token]/page.tsx` | 80 | deposit order by signed token | pay button | starts the balance payment | none |
| `invoice/[token]/page.tsx` | 86 | invoice by signed token | - | - | none |
| `back/[number]/route.ts` | 91 | back from the gateway unpaid | - | reopens the checkout | none |
| `recover/[token]/route.ts` | 79 | abandoned-cart link | - | restores the cart | none |
| `return/[provider]/route.ts` | 119 | gateway return | - | verifies the return, marks the attempt | none |
| `start/route.ts` | - | cart → checkout | - | draft | none |

Also in Rust already: `place-plan` (placeOrder as a plan, Next compares in shadow with
`STOREFRONT_RS_PLACE_SHADOW`) and `place` (placeOrder that writes, behind `STOREFRONT_RS_PLACE=1`;
Next still starts the gateway), and the gateway webhooks (`actions/webhooks_pay/`: Razorpay,
Cashfree, Decentro, Snapmint; off, nothing forwards there).

## 2. What must stay exact (security and money)

- **Totals are computed on the server, once.** Subtotal, discount, shipping, payment fee or
  discount, gift cards, store credit, GST and the COD decision come from `checkoutTotals` /
  `placeOrder`. A Rust page only *shows* stored order columns; it never recomputes a figure that
  was charged. Rust's `summary.rs` / `place_plan.rs` match TS by parity cases and the shadow
  compare; keep it that way until the shadow log is clean for a week.
- **Gateway signatures.** Webhooks check the gateway's signature with the store's decrypted keys
  (`webhooks_pay/gw.rs`, `secrets.rs`); the return route (`return/[provider]`) verifies the
  gateway's signed return. Never trust a status in a query string.
- **Idempotency.** One order per cart (`lockCartOrReplay`, cart row `for update`); payment
  attempts keyed `<order id>:<attempt>`; webhook events stored first and deduplicated
  (`payment_event`); refunds settled once.
- **Order creation** is one transaction with locks in a fixed order (cart, stock rows by id, order,
  payment). Rust writes only through `place` with Next deciding; Rust never calls a gateway.
- **Who may see an order page.** The signed-in owner (`wc_customer`), or an order-view token
  `<orderId>.<expiresMs>.<mac>` (HMAC-SHA256 with `SETTINGS_SECRET` over
  `order-view:<orderId>.<expires>`, base64url), moved from `?t=` into the path-scoped `wc_ov`
  cookie by the proxy before any HTML. Anything else is a 404.
- **Pixels fire once per order** (`ord_<orderId>` event id, the Google tag's localStorage mark) and
  never for a test order, a replacement, an all-store-credit order or a staff order.

## 3. Step plan (smallest risk first; each off by default, hands back to Next when unsure)

| # | Step | Size | Risk | Notes |
|---|---|---|---|---|
| 1 | **Thank-you page, settled states** (this change) | M, ~1.5 k lines Rust + generator | low: read-only, no forms | kind `thank-you` |
| 2 | Thank-you: the gift card bought and the visitor cases today handed back (`wc_vid`: port the discovery `after()` write as an action, or skip it) | S | low | needs the discovery write in Rust or a beacon |
| 3 | Invoice token page (`invoice/[token]`) | S | low: read-only, signed token | same token helpers |
| 4 | Thank-you: app cards (GST invoice links with signed links, affiliates, self-service help panel) | M | low-medium: minting signed links | port `signedInvoiceLink` etc. |
| 5 | Thank-you: waiting states (confirming poller, UPI QR, transfer details) | M | medium: a poller + QR, the "I have paid" form posts to Next's action | keep the actions in Next, draw the markup |
| 6 | Balance token page (`balance/[token]`) | S-M | medium: starts a payment | payment start stays Next's |
| 7 | Pay page (`pay/[number]`) markup; the gateway still opened by `pay-client` JS | M | medium | the island can stay a React bundle |
| 8 | Payment actions as Rust actions (`retryPayment`, `payOnline`, `shopperPaid`, `checkQr`, `payAnotherWay`) | L | high: payments | differential review, shadow first |
| 9 | Routes `back`, `recover`, `return/[provider]`, `start` | M each | high: return signatures, reopening drafts | after 8 |
| 10 | The checkout form page itself (markup + its islands) | XL | high | the reads are already Rust actions |
| 11 | Place order: switch `STOREFRONT_RS_PLACE=1` on after a clean shadow week; then the gateway start | L | highest | last |

## 4. Phase 1 done here: the thank-you page

- `apps/storefront-rs/src/pages/render/thank_you/` (`mod.rs` the HTML and the hand-back rules,
  `load.rs` the reads and access, `tests.rs`, `testdata/thank_you_cases.json`).
- `Kind::ThankYou(n)` for `/checkout/thank-you/<1-9 digits>` (routes.rs); drawn on Blocks themes
  only, inside the store layout with the header and footer hidden (`StoreChrome`), `no-store`,
  never kept in the page cache, `noindex`, the layout's default title.
- Proxy kind `thank-you` (`lib/storefront-rs/route.ts`), off until listed in `STOREFRONT_RS_PAGES`.
- `quote.rs` `format_range` is now `pub(crate)` (the same en-IN delivery range the page shows).
- Parity: `tools/page_parity/gen_thank_you.tsx` (+ `thank_you_stubs/setup.sh`) renders React's
  `ThankYouTemplate` with the props `page.tsx` derives, for 8 cases: paid online signed in, COD
  pending verification (no logo, no email, COD fee), pre-order shipped in two parcels (one on
  hold, payment discount), partial store credit + gift card after a failed attempt (empty store
  name, foreign help number), signed out with the order cookie (Snapmint), cancelled (details in
  full, unknown state code), a gift card bought, all store credit. Rust's `main_html` is
  byte-equal on all 8 (React's hoisted logo preloads compared separately; `useId` normalised).
  A failed payment is checked as a hand-back (`thank-you:failed`), as are awaiting, draft,
  pay-online, balance and abroad.

Run the generator (scratch output only):

```sh
S=<scratch>/ty; bash apps/storefront-rs/tools/page_parity/thank_you_stubs/setup.sh "$S"
cd "$S" && bun --no-env-file gen-thank-you.tsx out.json
cp out.json <worktree>/apps/storefront-rs/src/pages/render/thank_you/testdata/thank_you_cases.json
```

### What Rust hands back to Next (`x-plain-skip-reason`)

`thank-you:liquid` (not a Blocks theme), `:staff` (`wc_staff_as=1`), `:query` (`?again`, `?back`,
`?wait` repeated), `:not-found` (no order or no access), `:draft`, `:awaiting` (UPI QR, transfer
details, Pay now: forms or the gateway's script), `:failed`, `:pay-online`, `:reopen`,
`:pay-another`, `:balance`, `:abroad`, `:ab` (`wc_ab=1` with a valid `wc_vid`: the A/B
measurement), `:self-service`, `:post-purchase`, `:order-links` (Affiliates installed, or GST
`storefrontLink: false`), `:logo` (no checkout or theme logo, or a theme logo that is not a valid
media ref), `:branding` / `:theme-colour`, `:estimate`, `:staff-check`.

### Not tested yet

- The page script (summary fold-out, sticky summary, Purchase pixel, Google purchase) is checked
  by unit tests on its text, not in a browser.
- The TS route test (`route.test.ts`, with the `invoice` and `balance` kinds) passed: 26 of 26,
  run in `wt-spa` with this branch's storefront `lib` files laid over and restored byte for byte.

## 5. Phase 2 (same day, branch `feat/rust-checkout-2`): steps 1 check, 2, 3, 4, 5

### Database check of the thank-you loader

On a throwaway copy of the local DB (`createdb -T commerce`, dropped afterwards; the Blocks theme
published on it, shapes added: a pre-order, a paid gift card, a bought gift card, partial store
credit), Rust (a debug build) and Next dev (the main checkout) were asked for the same
orders with the same `wc_ov` token and the `<div class="ck">` block compared (React `useId`,
`<!-- -->` and the signed link's `e=`/`t=` normalised):

- **Equal on 19 orders**: paid online (73, 71, 70, 60, 58, 1), a test order (69), pre-order (57),
  cancelled (48, 12), COD pending (22), gift card paid (42), gift card bought (34), partial store
  credit (35), GST invoice + credit note links (72, 59, 56), confirming (7 gateway, 13 transfer
  without details), and confirming after `?wait=1` on a `client` session.
- Access: no token, a junk token and another order's token are 404 on both; Rust sends
  `no-store` and `robots: noindex, nofollow`.
- Fixed on the way: a theme logo without `mediaId` made Next fall back to the default theme (Rust
  now hands back `thank-you:logo`); the empty `extra` wrapper `<div>` Next always draws was missing.
- Next accepted a Rust-signed GST link (passes the HMAC; the local PDF itself is missing on both).

### Step 2: the discovery write

`record_discovery_checkout` (actions/visitor.rs), the same SQL as `recordDiscoveryCheckout`, runs
in its own write transaction after a drawn page when `discoveryVisitor` allows it (not for test
orders). Checked on the DB copy: one `checkout` row per visitor per 30 minutes, on both servers.
The A/B measurement (`wc_ab=1`) stays Next's (`thank-you:ab`).

### Step 3: the invoice token page (`/checkout/invoice/<token>`, proxy kind `invoice`)

`thank_you/invoice.rs`. The `draft-invoice` token is verified exactly as TS; a paid or cancelled
order is a 307 to its thank-you page with a fresh `order-view` token (`sign_order_token`, 10 years;
Next accepted it); a payable invoice hands back `invoice:payable` (the Pay form); a bad token or no
order draws "This invoice link is no longer valid" (equal to Next). Other hand-backs:
`invoice:liquid`, `invoice:staff`, `invoice:odd-id`, `invoice:branding|theme-colour|logo`.
Parity: `tools/page_parity/gen_invoice.tsx`, 6 looks, byte-equal.

### Step 4: app cards

GST invoices app links (`documentLinkPath`: HMAC key from `gst-invoices-download-link`, 30 days)
are signed and drawn (a unit test pins the mac to Node's). Affiliates ("Share and earn", enrol
token) and the self-service help panel (server actions) stay hand-backs.

### Step 5: waiting states

"Confirming your payment" is drawn, with a small poller (every 5 s it fetches the page and reloads
once the headline is gone; Next calls `router.refresh()`). The UPI QR, transfer details, "I have
paid" and Pay now stay Next's (`thank-you:awaiting`): each holds a form or the gateway's script.

### Step 6: the balance token page (`/checkout/balance/<token>`, proxy kind `balance`)

`thank_you/invoice.rs` with `Link::Balance`, the same way as the invoice link: the `balance`
token verified exactly as `verifyBalanceToken` (purpose `balance`; a `draft-invoice` token or an
expired one is refused); a balance still owed (`balanceView` not null: paid at checkout, not
cancelled or a draft, no `balance_paid_at`, `balance_due_paise > 0`) hands back `balance:payable`
(the Pay button starts the gateway); any other order found is a 307 to its thank-you page with a
fresh `order-view` token; a bad token or no order draws "This link is no longer valid. Sign in to
your account to see the order." Other hand-backs: `balance:liquid`, `balance:staff`,
`balance:odd-id`, `balance:branding|theme-colour|logo`.

Checked on a throwaway DB copy (dropped) against Next dev: owed (hand-back; Next shows the Pay
form), balance paid, cancelled with a balance, unpaid open with a balance, no balance (all 307 to
the same thank-you path on both; Next opened Rust's token), junk, wrong-purpose and expired tokens
(the unavailable block equal, title, `noindex, nofollow` and logo preload equal, `no-store`).
`gen_invoice.tsx` now draws every look for both pages (12 cases, byte-equal).

### Generators

```sh
S=<scratch>/ty; bash apps/storefront-rs/tools/page_parity/thank_you_stubs/setup.sh "$S"
cd "$S" && bun --no-env-file gen-thank-you.tsx ty.json && bun --no-env-file gen-invoice.tsx inv.json
cp ty.json  <worktree>/apps/storefront-rs/src/pages/render/thank_you/testdata/thank_you_cases.json
cp inv.json <worktree>/apps/storefront-rs/src/pages/render/thank_you/testdata/invoice_cases.json
```

`gen-thank-you` now has 11 cases (adds GST links and two confirming states).

### To turn it on (owner, later)

Add `thank-you`, `invoice` and `balance` to `STOREFRONT_RS_PAGES` on dev first (a storefront variable change
restarts it).

## 6. Step 8 (branch `feat/rust-checkout-3`): the payment buttons, Rust actions + shadow (all off)

Owner answers (1 Jan 2027): each step shadows one clean week on dev, then one on live; Waimers +
Razorpay first, test-mode payments on live first; a differential review and then the owner's yes
before each switch; Rust may read the stores' encrypted gateway keys like the Rust webhooks do,
never logging or showing them.

- **Rust** (`apps/storefront-rs/src/actions/checkout/pay_actions.rs`, no gateway call anywhere):
  - `POST /rs/actions/checkout/pay-plan`: one read-only snapshot, always rolled back. It returns
    what retry, "I've paid", check-QR or confirm would do. `pay-online` and `pay-another` hand
    back (`not ported`), as do a retry behind an expired UPI QR (TS asks the gateway first), a
    confirm on a gateway other than Razorpay, and OAuth-connected Razorpay.
  - `POST /rs/actions/checkout/pay`: the database part of retry (the new attempt row, numbered
    under the order's row lock: a double tap gives one `create` and one `reuse`; the unique
    `(store_id, idempotency_key)` index is the backstop) and of "I've paid" (session `shopperPaid`,
    `last_activity_at`, the system note). Nothing in Next calls it yet.
- **Access** is copied exactly: the order by its reference (`2441`, `D57`, `-57`). Then either
  the owner of the forwarded `wc_customer` session (read like `customerForSession`; a customer id
  in the body is ignored) or an `order-view` token for that order. Anyone else gets
  `{access:false}`.
- **Confirm** never uses a status from the browser:
  - Razorpay's handler signature is HMAC-SHA256(key secret, `<order>|<payment>`), compared in
    constant time.
  - A bad signature is `failed` and a missing one is `pending`, both passed through
    `nextPaymentStatus`.
  - A good signature only means "ask Razorpay".
- **Next shadow** (`lib/storefront-rs/pay-shadow.ts`, `pay-compare.ts`, wired into
  `lib/payment-actions.ts`):
  - Switch: `STOREFRONT_RS_PAY_SHADOW=1` plus `STOREFRONT_RS_URL`. Off, nothing is asked.
  - The plan is asked alongside the real work with a 3 s timeout, and compared in `after()`.
  - Rows: `select path, reason, count(*) from rust_handback where service = 'storefront-rs' and
    path like 'pay-plan:%' group by 1, 2 order by 3 desc;`. The reason is `same`, `differs` (plus
    `pay-plan:<action>:<field>` rows), `raced`, `asked` (check-QR, logged only) or a hand-back
    reason.
- **Tests**:
  - Rust unit tests: 13 passed (order refs, UTR cleaning, the Razorpay signature pinned to
    Node's HMAC, status moves).
  - DB parity test: `apps/storefront-rs/tools/actions_parity/pay.parity.test.ts`. It covers the
    retry plan against `retryPayment`, the refusals, the 10-an-hour cap, access (stranger,
    session, token), the write against core on a twin order, the double tap, "I've paid" against
    `recordShopperPaid`, and confirm against `RazorpayProvider.confirm`. All with `GatewayDouble`,
    no real gateway.
  - Run it like `place.parity.test.ts` (`RS_BIN=...`).
  - Known gaps, logged not fixed:
    - Next checks gateway availability before `retryPayment` (compared as `skipped`).
    - Rust's confirm finds keys with the webhook `resolve()`, not `storeStartedPaymentProviders`.
    - Check-QR is only logged.
