# UPI AutoPay webhook: no double charge, system actor, Rust copy (off)

Branch `feat/autopay-webhook`, made from `d1f792e3a`. Not pushed. Route:
`POST /api/billing/autopay-webhook` (Razorpay subscriptions on the platform account, plan bills).

## The double-charge risk (TS, fixed)

Before, after the `last_payment_id` claim, the only "already billed?" check was a sales-store
`payment` row with `provider_payment_id = <Razorpay payment id>`. That id is written only by
`applyPaymentStatus`, at the very end. `createPlanBill` commits in separate transactions:

1. the sales order and its waiting pay attempt (`placeSalesOrder`)
2. the `plan_payment` row (`due`)
3. the cancels of the merged fee orders

If anything after step 1 threw (most directly the capture), the catch released the claim. It
logged "Nothing was billed", which was false. Razorpay's retry then found no payment with that id
and ran `createPlanBill` again. The second run:

- cancelled the first `due` bill;
- placed a second sales order and marked it paid.

The first sales order stayed open with a live pay attempt. If that one was ever paid,
`markPlanBillPaid` turned its `cancelled` bill into `paid` (it skips only `paid`) and extended the
plan again. That is two charges for one AutoPay payment. A second gap: a failed `plan_payment`
insert left an orphan sales order, and every retry placed another one.

Fix:

- Migration `0333_plan_payment_autopay_payment` (additive): `plan_payment.autopay_payment_id`
  plus a partial unique index. A charge's bill carries its Razorpay payment id, so there is one
  bill per payment at most, enforced by the database.
- `billCharge` resumes instead of redoing. It finds the bill by payment id. When there is none
  yet, it creates it. Then it captures the bill's own latest attempt, cancels any merged fee
  orders still open (`cancelMergedFeeOrders`, safe to repeat), and finishes with one
  "AutoPay paid plan bill" Activity row. That row is the "done" marker: a retry that finds it
  answers `ignored`.
- `createPlanBill` cancels the sales order again if the bill insert fails, and puts the owed fees
  back to `due`.
- Status events are compare-and-set (`status <> new and status <> 'cancelled'`). A duplicate
  `halted` at the same moment sends one email, and a repeat no longer touches `updated_at`.
- Signed JSON of the wrong shape is `ignored` and never crashes. This covers `null`, numbers,
  lists, non-text ids and event names like `constructor`, which used to throw on `payload` of
  null or on prototype keys. A signed body that is not JSON still throws (a 500). Only Razorpay can
  sign, so this is a broken delivery, and the retry is right. This is kept on purpose.

## System actor

Every Activity row the webhook writes says **System (AutoPay)**: `actor_user_id` null,
`source 'worker'`, area `billing`. These are the rows:

- `billing.autopay.status`: "UPI AutoPay turned on/stopped/turned off", with the before and after
  status.
- `billing.autopay.charge`: "UPI AutoPay paid plan bill #n", with the Razorpay payment id, the
  order number and the amount.

`app.actor_name` is set to the same value, so `inventory_adjustment.actor_name` and the
sales-store order writes made under it carry it too. Outbox events have no actor column, so they
are unchanged.

## Rust copy (off)

- `apps/api-rs/src/procs/billing2/autopay_hook.rs` does the same as TS:
  - HMAC-SHA256 over the raw body, compared in constant time; 401 `Bad signature`.
  - 404 `AutoPay is off` without keys.
  - One transaction under a store-less system context (`System (AutoPay)`).
  - The same state changes, activity rows and outbox events.
  - The Razorpay cancel and the `autopay_failed` email (same copy, platform sender) after commit.
  - The answer `{"ok":true,"result":…}` as `application/json`.
  - It hands back (501 `x-api-rs: fallback`, nothing written) on a signed non-JSON body, a missing
    sales-store env, or any error. TS then answers on the same body.
- `next_routes/autopay.rs` is group `autopay`, wired in `main.rs`, with a body cap of 1 MiB
  (above that it hands back).
- `billing3.rs`: the sales-order writes take the actor name for system sessions only. Staff paths
  are unchanged.

### Env for the api-rs service (the owner pastes the values)

```
PLATFORM_RAZORPAY_KEY_ID=${{shared.PLATFORM_RAZORPAY_KEY_ID}}
PLATFORM_RAZORPAY_KEY_SECRET=${{shared.PLATFORM_RAZORPAY_KEY_SECRET}}
PLATFORM_RAZORPAY_WEBHOOK_SECRET=${{shared.PLATFORM_RAZORPAY_WEBHOOK_SECRET}}
```

Also needed, and api-rs may have them already: `PLATFORM_SALES_STORE_ID`, `SETTINGS_SECRET`,
`STOREFRONT_URL`, and the platform email settings (`SENDER_EMAIL_PROVIDER` with its `SES_*` or
`RESEND_API_KEY`, `PLATFORM_EMAIL_FROM`, `PLATFORM_EMAIL_NAME`). When one is missing, api-rs hands
back and TS answers.

### Turning it on

Add `autopay` to `API_RS_ROUTES` on api-rs (api-rs must sit behind the admin-spa server, which
replays hand-backs on Next). To roll back, remove it again. TS answers, and its tables and
migration are the same.

## Checks run (local, fakes only, no Razorpay or SES calls)

- `packages/core/src/billing/autopay-webhook.test.ts` (new, 12 tests). Against the old code,
  8 failed:
  - duplicates: no payment id was recorded on the bill;
  - retry after a failed capture: **2 bills**;
  - retry after a failed last step: nothing to redo;
  - retry after a failed fee cancel: the fee order stayed open;
  - out of order: no ids recorded;
  - halted at the same moment: **2 emails**;
  - signed `null`: TypeError crash;
  - actor: no Activity rows.

  With the fix: 12/12 passed.
- All of `packages/core/src/billing/`: 17 files, 124 tests passed.
- Type check of core: only the 2 errors in `src/payments/market-currency-payment.test.ts` that
  were already there. db: clean. Biome: clean.
- `cargo test --bin api-rs`: autopay 4, billing 8, next_routes 29, all passed.
- `apps/api-rs/tools/autopay_parity.ts`: TS in process versus api-rs over HTTP, on identical
  throwaway databases. It compares the answer, every written table (new ids and fresh times
  masked), the Razorpay calls and the SES bodies. Result: **39 the same, 0 different**, covering:
  - the group off, AutoPay off, and the bad signatures;
  - the odd shapes and the BOM;
  - activated, charges with fees riding along, duplicates, out of order, halted (email) and
    halted again;
  - a charge on a halted mandate, and resuming a half-made charge;
  - cancelled, then a late activated, late halted and a charge on the cancelled mandate (the
    Razorpay cancel);
  - 4 identical charges at once on each side (1 bill each, the same answers);
  - completed.

  The one hand-back is a signed non-JSON body, as designed. The tool reads the body and the JSON
  type the way Next on Node does: a leading BOM dropped, `application/json`.

## Live test plan (after release, Razorpay **test mode**, owner)

1. On the platform Razorpay account in test mode, set the webhook to
   `https://admin.koomerce.app/api/billing/autopay-webhook` with the test webhook secret, with the
   events `subscription.authenticated/activated/charged/pending/halted/paused/resumed/cancelled/completed`. Put
   the test keys and secret in the shared variables above.
2. On a test store: Plan & billing → turn on UPI AutoPay → approve the mandate with a Razorpay
   test UPI id (`success@razorpay`).
3. In the Razorpay dashboard → Webhooks, check that each delivery got `200 {"ok":true,...}`.
4. In the admin, check:
   - Plan & billing shows the plan bill paid and the new period end.
   - The sales store has a paid order with the GST invoice.
   - Settings → Activity log has "UPI AutoPay turned on" and "UPI AutoPay paid plan bill #n", by
     System (AutoPay).
5. Send the same delivery again from the dashboard ("Resend"). It should answer `ignored`, with no
   second order and no second Activity row.
6. Failed payment: charge with a failing test UPI (`failure@razorpay`) until Razorpay halts the
   mandate. The owner gets one "UPI AutoPay could not pay" email, and the mandate shows stopped.
7. Cancel AutoPay in Plan & billing: the mandate shows turned off. A later event from Razorpay
   must not turn it back on.
8. First with TS answering (as released). Then, if wanted, add `autopay` to `API_RS_ROUTES` and
   repeat steps 2–7.

Rollback: remove `autopay` from `API_RS_ROUTES`. The TS fix itself is a normal revert. Migration
0333 is additive and can stay.

## Left as is

- The TS route reads billing env through `resolveBillingEnv` (a database read). Rust reads
  `PLATFORM_SALES_STORE_ID` from env and hands back without it.
- The "done" marker is an Activity row. Activity is pruned after 365 days, long after any
  Razorpay retry.
- The parity of `cancelAutopay` (#1957) is untouched.
