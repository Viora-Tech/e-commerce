# Claw Gears order numbered #2573 from Waimers' sequence (12 Dec 2026)

## What happened on live

On 10 Dec 2026 at about 18:57 IST a shopper paid ₹399 on clawgears.in (Razorpay
`pay_UAMNlvlGeG7Jom`, gateway order `order_UAMMi0ODRgcdta`, notes draftNumber D15, orderId
`01a26021-def8-7341-a8c3-025efd9b3246`). The Claw Gears checkout draft #D15 was converted into an
order, but it took **#2573 from Waimers' order counter**. Its GST queue draft
(`01a26023-3a63-7584-b9c1-3a8a0a9b0dcd`) was written into **Waimers'** queue, and issuing it there
failed with "order not found".

## Root cause

There are two parts. The bug needs both of them.

1. **Code: lookups by gateway reference or id with no store filter.** These lookups rely only on RLS:
   - `findPaymentId` (`packages/core/src/payments/confirm.ts`, before the fix around line 70)
     selected `payment` by `provider_ref` alone.
   - `applyPaymentStatus` read the payment and its order by id alone.
   - `convertCheckoutDraft` (`packages/core/src/order/checkout-draft.ts:135`) read the order by id
     and then called `takeOrderNumber(ctx.tx, ctx.storeId)`. `ctx.storeId` is the store of the
     webhook URL, not the store of the order.
   - The `payment_event` dedupe select in `handlePaymentWebhook` (`webhook.ts`) had no store filter.
   - `enqueueOrderParcels` (GST plugin `queue.ts`) queued a draft for any order id. A foreign key
     check ignores RLS, so a draft can point at another store's order.

2. **Deployment (most likely): the worker's `DATABASE_URL` login bypasses RLS.** It may be a
   superuser or a `BYPASSRLS` role, for example the platform's Postgres superuser instead of the
   `app` role (NOBYPASSRLS).
   - Under the `app` role, RLS hides another store's rows, and `WITH CHECK` refuses writes to them.
     The live result (a Claw row numbered from Waimers' counter, and a Waimers outbox event and
     invoice for that Claw order) cannot happen in one RLS-scoped transaction.
   - The new regression test shows this. On the `app` login, the old code keeps the stores apart
     (that test passed before the fix). On a login that bypasses RLS, the old code reproduces the
     live result exactly (5 of 6 tests failed before the fix).
   - Production moved from Dokploy to the new deploy platform on about 9–10 Dec, just before the
     bug. The admin still says "order not found" for that order, so the admin probably uses the
     `app` role and only the worker env is wrong. **This is not verified.** Confirm it on live with
     query 0 below.

The path on 10 Dec:

1. Both stores use **one Razorpay account**.
2. Razorpay sent `payment.captured` to Waimers' webhook URL
   (`/webhooks/payments/razorpay/<waimers id>`).
3. The worker opened `withStore(waimers)`. Because RLS was not enforced, `findPaymentId` found
   Claw's attempt by `provider_ref`.
4. `convertCheckoutDraft` converted Claw's draft #D15 and took Waimers' next number (#2573).
5. `recomputeOrderStatuses` wrote `order.paid` to the outbox with Waimers' `store_id`.
6. The relay then ran the GST plugin under Waimers, and the plugin queued the invoice draft in
   Waimers' queue.
7. Any later delivery of the same event to Claw's URL found the event already marked processed. The
   dedupe select had no store filter.

## Fix (dev)

- `findPaymentId` and `applyPaymentStatus` filter `payment.store_id = ctx.storeId`. Another store's
  attempt is now "unknown reference": the event is stored and acknowledged, and nothing is applied.
- The `payment_event` dedupe select filters by store. Each store's delivery of a shared account's
  event is processed on its own.
- New guard `assertOrderInStore` (`packages/core/src/order/store-scope.ts`, error
  `ORDER_STORE_MISMATCH`). `convertCheckoutDraft`, `convertDraft` and `applyPaymentStatus` throw
  before numbering or paying an order whose `store_id` is not the transaction's store.
- `findSameItemsDraft` filters by store.
- GST `enqueueOrderParcels` queues nothing for an order that is not in its store. A manual queue
  gets `order_not_found`.
- The worker checks its DB login at boot (`connectionRole` in `packages/db/src/rls-role.ts`). If the
  login bypasses RLS, it logs `database role bypasses RLS` and reports it to Sentry. It does not
  refuse to start, so a wrong env cannot take checkout down.

Tests: `packages/core/src/payments/cross-store-webhook.test.ts` (new, 6 tests, on both the owner
login and the `app` login) and a cross-store case in
`packages/plugin-gst-invoices/test/parcels.test.ts`.

## Owner actions on live (no code)

1. Run query 0 to see which role the apps log in as. If the worker (or any app) uses a superuser
   or BYPASSRLS login, point its `DATABASE_URL` at the `app` role.
   - If the role does not exist, create it as `deploy/postgres/init.sh` does.
   - Then run `select apply_store_rls();` as owner, so the grants exist.
   - Keep the superuser only in `DATABASE_URL_OWNER`.
2. If both stores share one Razorpay account, add Claw Gears' webhook URL
   (`/webhooks/payments/razorpay/<claw store id>`) in the Razorpay dashboard. With the fix,
   Waimers' endpoint ignores Claw's payments. Without Claw's own endpoint, Claw captures depend on
   the browser return and the reconcile sweep.
3. Repair #2573 and its invoice draft by hand, with the owner's OK for each write. Queries 1–4 list
   what to touch.

## Read-only detection SQL (live)

```sql
-- 0. Which logins are connected, and do they bypass RLS?
select a.usename, a.application_name, count(*) as conns, r.rolsuper, r.rolbypassrls
from pg_stat_activity a join pg_roles r on r.rolname = a.usename
where a.datname = current_database()
group by 1, 2, 4, 5 order by 1;

-- 1. Orders whose payment rows sit in another store.
select o.id, o.store_id as order_store, p.store_id as payment_store, o.number, p.provider_ref
from payment p join "order" o on o.id = p.order_id
where p.store_id <> o.store_id;

-- 2. Outbox events (order.paid, order.placed, ...) written under another store than their order.
select e.id, e.type, e.store_id as event_store, o.store_id as order_store, o.number, e.created_at
from outbox_event e join "order" o on o.id::text = e.payload->>'orderId'
where e.store_id <> o.store_id
order by e.created_at desc;

-- 3. GST invoices / queue drafts in another store than their order.
select i.id, i.status, i.store_id as invoice_store, o.store_id as order_store, o.number
from invoice i join "order" o on o.id = i.order_id
where i.store_id <> o.store_id;

-- 4. Order numbers at or past their own store's counter (taken from another sequence), and
--    numbers that also exist in another store in the same week (cheap collision check).
select o.store_id, o.id, o.number, c.value as counter_next
from "order" o join store_counter c on c.store_id = o.store_id and c.name = 'order'
where o.number >= c.value;

select a.store_id, a.number, a.id, b.store_id as other_store, b.id as other_id
from "order" a join "order" b
  on b.number = a.number and b.store_id <> a.store_id
 and abs(extract(epoch from (b.placed_at - a.placed_at))) < 7 * 86400
where a.number > 0 and a.placed_at > now() - interval '30 days';

-- 5. Notes, notifications and gateway events under another store than their order.
select 'order_note' as t, n.id, n.store_id, o.store_id as order_store
from order_note n join "order" o on o.id = n.order_id where n.store_id <> o.store_id
union all
select 'notification', n.id, n.store_id, o.store_id
from notification n join "order" o on o.id = n.order_id where n.store_id <> o.store_id;
```

Query 4b also matches harmless number overlaps between stores (each store has its own series).
Read it together with 1–3: a real mix-up shows up in 1, 2 or 3 as well.

## Could other orders be affected?

Yes, possibly. It can affect any gateway payment of one store whose webhook reached another store
on the same gateway account while the worker ran on an RLS-bypassing login, so since the platform
move (about 9–10 Dec). Every other worker path that reads by id alone was also unprotected in that
window. Queries 1–3 find them.

## Missing notifications since about 10 Dec (#2572 to #2581): config, not this bug

How notifications flow:

1. An `outbox_event` row is written in the order's transaction.
2. The worker's outbox relay (`apps/worker/src/outbox-relay.ts` → `relayStoreOutbox`) runs every
   5 s. It runs `withStore(row.store_id)` per store and enqueues a `{notifications}-send` job with
   `row.store_id`.
3. The notification worker (`apps/worker/src/notifications.ts` → `deliverNotification`) resolves
   the store's channels: its own email or WhatsApp apps, plus the platform SES sender from
   `SES_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` and `PLATFORM_EMAIL_FROM`.
4. A `notification` row is written **only when a channel tries a send** (sent or failed).

So no rows at all, not even failed ones, means one of these:

- (a) the jobs never ran: the notification consumer is not running, or it reads a different
  Valkey/Redis than the relay; or
- (b) the store resolved **zero channels**: SES env is missing on the new platform worker, and the
  store's own email or WhatsApp credentials did not load (for example, a different
  `SETTINGS_SECRET`).

The relay's store scope is correct: it uses `row.store_id`, and it worked for the Claw GST draft. The
GST draft landed in Waimers only because the webhook wrote the event under Waimers. The doubled rows
on #2567–#2570 are not two workers: `notification` is unique per (order, channel, template), so
"one sent, one failed" is two channels, such as email sent and WhatsApp failed.

Checks on the platform:

- Does the worker env have the SES and `PLATFORM_EMAIL_*` variables, and the same `SETTINGS_SECRET`
  as the admin?
- Do the worker logs show `notification sent` / `notification failed` lines?
- Does the worker use the same `REDIS_URL` as the admin and storefront?
