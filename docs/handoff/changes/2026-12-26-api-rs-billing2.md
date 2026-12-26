# api-rs: billing round 2 and WhatsApp setup (unswept)

Branch rust-move. One `cargo check -j 1` run; not built into an exe and not swept. Harness sections: `PW_ONLY=billing2` (and `billing2,billing2-sales`), `PW_ONLY=whatsapp2`.

## Billing: what moved to Rust

New file `apps/api-rs/src/procs/billing2.rs`. leftovers5.rs keeps the specs and sends these calls to it:

- **Plan page:** `billing.view`.
  - Includes the plan row, this month's usage (orders, sales, staff, storage, AI), plan bills and fee bills with their signed sales-store links, this month's per-order fees, pace, the upgrade nudge and the founding offer.
- **Quotes:** `billing.quote`. Proration and founding prices are worked out exactly as `quotePlanChange` does, including JS rounding.
- **Usage bill CSV:** `billing.usageBillCsv` now returns the file itself.
- **Paid apps:** `billing.apps` also works when a sales store is set (signed order links).
- **New stores:** a store with no plan row gets the 14-day Growth trial row, as `ensureStorePlan` does.
- **UPI AutoPay:** `billing.startAutopay` and `billing.cancelAutopay` work with the platform Razorpay keys.
  - Calls go through `RAZORPAY_BASE_URL`, which is for tests only and is ignored in production unless it points at loopback.
  - `cancelAutopay` copies TS bug #1957 on purpose: a Razorpay failure is ignored and the mandate is still marked cancelled. The code has a comment saying so.
- **Plan changes and purchases:**
  - `billing.choose` covers the scheduled downgrade, "already on that plan" and "unlimited" (409), and "no sales store" (412).
  - `billing.buyApp` and `billing.buyCredits` cover their 409 and 412 answers.

## Billing: still on TS

- **Any call that places a sales order.** This covers `choose` charging now, `buyApp` and `buyCredits` whenever a sales store is set. TS runs the draft engine on another store, in several transactions of its own.
- **`choose` without a sales store** when TS's fee claim would change rows, or when the plan row is new. TS commits these changes before it refuses.
- **`buyApp` on a priced app** when the store has no plan row.
- **Odd stored data:** unknown plan ids, or a usage bill month not shaped `YYYY-MM`.
- **A CSV row at midnight IST.** The JS engine may write the hour as 00 or 24.

## TS change (minimal)

`packages/core/src/billing/autopay.ts` now builds its Razorpay API base for each call from `testBaseUrl('RAZORPAY_BASE_URL')`. This is the same helper and the same rules the Razorpay adapter uses. The default is still `https://api.razorpay.com`.

## Harness

- **Razorpay fake:** `tools/razorpay_fake.ts` gained `/v1/plans`, `/v1/subscriptions` and `/v1/subscriptions/:id/cancel`. Cancelling `sub_pwfail…` is refused.
- **Settings for the section:** `parity_writes.ts` sets made-up platform AutoPay keys when `billing2` is named. With `billing2-sales` it also sets a made-up sales store id.
- **Checks:** each case compares the Razorpay requests from both sides.

## Bugs

- #1962: a failed plan change takes the fees off the plan bill that is still due, so the fees can be paid twice. Rust hands this case back to TS.

## WhatsApp: what moved to Rust

New file `apps/api-rs/src/procs/whatsapp2.rs`, with small changes in leftovers4.rs:

- **Setup and templates:** `platformApps.whatsappSetup`, `platformApps.whatsappTemplates`, `platformApps.submitWhatsappTemplates` and `inbox.whatsappTemplates`.
- **leftovers4's Meta branches:**
  - `checkoutSettings.phoneCode` in template mode.
  - `marketing.campaigns.whatsappTemplates` with a WhatsApp channel.
- **Still on TS:** `platformApps.completeWhatsapp`. Core's signup client hard-codes graph.facebook.com and draws a random PIN.

## WhatsApp: TS change (minimal)

`@commerce/notifications-whatsapp` exports `graphApi()`. It is read each time it is called:

- **Default:** the real `https://graph.facebook.com/v26.0`.
- **Tests:** when `META_GRAPH_BASE_URL` is set, its value plus `/v26.0`. This is the same variable that pixels and api-rs already use.
- **Production:** an override is only taken when it points at loopback.

`GRAPH_API` is still exported. The harness fake is `tools/fake_meta.ts`, section `PW_ONLY=whatsapp2`.

TS issues spotted on the WhatsApp side are listed in the security review. They are not filed yet.

## Round 3: sales orders and WhatsApp signup (unswept)

One `cargo check -j 1` run, passed. Not built into an exe and not swept. Harness sections: `PW_ONLY=billing3`, `PW_ONLY=billing3-nosales`, `PW_ONLY=whatsapp3`.

### Billing: now in Rust

New file `apps/api-rs/src/procs/billing2/billing3.rs`:

- **Placing a sales order** on the platform sales store: a draft, the buyer's GSTIN, the draft converted, a payment attempt. It runs as the sales store, inside a savepoint.
- **`billing.choose`** when it bills now, with or without a sales store.
- **`billing.buyApp`**, including a priced app when the store has no plan row.
- **`billing.buyCredits`**.

TS commits each step in its own transaction. Rust runs one transaction. When the call answers an error, Rust replays the steps TS would already have committed, in the same order:

- the new trial plan row;
- the fee claim, with #1962 copied on purpose (the code has a comment saying so);
- fees already paid on their own link;
- fees put back after a failed sales order.

Nothing in these calls reaches outside. A payment attempt is only a database row, and the gateway is asked later at checkout. So a hand-back to TS is safe at any point.

One known difference: a database error after the sales order is placed rolls everything back in Rust. TS would keep the placed order and the bill.

Small edits in shared files:

- `kit_writes_money22.rs`: `place_draft` is split, and `place_draft_core` can skip the router's `order.placed`.
- `kit_writes_money16.rs`: `cancel_order` is now `pub(super)`.
- `leftovers4.rs`: `account_view` is now `pub(super)`.

### WhatsApp: now in Rust

`platformApps.completeWhatsapp` is in the new file `apps/api-rs/src/procs/whatsapp2/whatsapp3.rs`.

- Every hand-back is decided before the first Meta call. After that call, a hand-back becomes a 500, so the one-time code is never exchanged twice.
- Still on TS: a WhatsApp Business app number (`businessApp: true`).

### TS change (minimal)

`packages/core/src/platform-apps/whatsapp-signup.ts`:

- **Graph base:** `graph()` gives graph.facebook.com, or `META_GRAPH_BASE_URL` in tests. It uses `testBaseUrl`, so production takes loopback only.
- **PIN:** `newWhatsappPin()` takes `WHATSAPP_TEST_PIN` when it is six digits and the app is not in production.

### Bugs

- #1967: a replaced bill's sales order stays open and payable. A credits top-up paid on the old link adds nothing; an app or plan bill can be paid twice.
