# Worker on the app login: audit (13 Dec 2026)

## Why

On production the worker's `DATABASE_URL` logs in as `postgres`, a superuser that bypasses RLS.
Admin and storefront use the shared `app` login (NOBYPASSRLS). That superuser login is what let
a Claw Gears payment webhook write rows into Waimers' store
(`2026-12-12-store-scope-order-number.md`, `2026-12-13-cross-store-order-cancel.md`). The owner
wants the worker on the app login as well.

## What was checked

Every worker entry point in `apps/worker/src/index.ts`, and the core, api and plugin code each one
runs:

- the scheduled sweeps;
- the queue workers: notifications, app events and jobs, outbox relay, automations, pixels,
  marketing, back in stock, media, store export, theme screenshots, AI bulk write, Inbox AI and
  WhatsApp, purchase documents, channel sync, push;
- the webhooks: payments, shipments, SES feedback, Meta and Shopify;
- the LISTEN connections (edge purge, storefront warm-up);
- the CLI scripts (`media:*`, `fees:backfill`).

Results:

- **Every cross-store job finds its stores through a SECURITY DEFINER lookup.** These are
  `stores_with_*`, `stores_for_platform_account`, `live_storefront_hosts`,
  `store_for_email_tag`/`store_for_sender_domain`, `bug_report_stores_for_issue`, and the billing
  `*_store` lookups. Each job then does its per-store work inside `withStore`. In the local
  database every such function the code calls (72 names) exists, is SECURITY DEFINER and owned by
  `postgres`, and the `app` role can execute it.
- **Webhooks take the store id from the URL** and open `withStore`, or (Meta, Shopify, SES)
  resolve it through a definer lookup first.
- **No raw `db.transaction`, `withoutStore` or unscoped query on a store table runs in the
  worker.** The only unscoped queries touch tables with no RLS that `app` can read and write:
  `exchange_rate` (FX rates), and `member`/`user`/`organization` (owner emails). Store export
  writes `platform_audit_event`; `app` has INSERT on it, and the export does not read it back.
- **The media scripts already find stores with `DATABASE_URL_OWNER`.** `fees:backfill` uses a
  definer lookup.
- **The worker ran on the app login before the move to the new deploy platform (about 9–10
  Dec).** `deploy/docker-compose.prod.yml` gives every service the same `DATABASE_URL`. Migration
  0114 (`idle_in_transaction_session_timeout = 5min` on `app`) was added after media jobs on that
  login hung on 11 Oct. Code added since the move was checked too: emails-stopped, Inbox WhatsApp
  send, the Meta messages webhook, WhatsApp coexistence sync. All of it follows the same pattern,
  and `checkEmailsStopped` is already tested on the app login.

Result: **no code change was needed.**

## Behaviour that changes with the switch

- **Idle-in-transaction timeout.** The `app` role ends a session that sits idle inside a
  transaction for 5 minutes. The superuser login had no limit. Worker code keeps slow external
  calls (couriers, gateways, ffmpeg, AI, storage) outside `withStore`, or under hard deadlines, as
  it did before 9 Dec.
- **RLS applies to the worker again.** A lookup by gateway reference or id can no longer reach
  another store. This closes the hole behind the Claw/Waimers bug.

## Guard test added

`packages/db/test/worker-store-lookups.test.ts` (3 tests) checks:

- every `select <fn>(` in `resolve-store.ts` and `store-sweeps.ts`, plus the billing lookups, is
  SECURITY DEFINER, owned by a role that bypasses RLS, and can be executed by `app`;
- every `stores_with_*` and `stores_for_*` function in the schema meets the same conditions;
- the test app login does not bypass RLS and can call a sweep lookup with no store set.

## What the owner changes on the deploy platform

Nothing needs to be released first. The worker code on `main` already runs on the app login, and
this commit only adds a test and this note. Switch it whenever you like:

1. Worker service → Environment: set `DATABASE_URL` to `${{shared.DATABASE_URL}}` (the same app
   login admin and storefront use). Remove the worker's own `postgres://postgres:…` value.
2. If the worker sets `DATABASE_URL_DIRECT` to the `postgres` login, point it at the app login
   as well (`postgres://app:<APP_DB_PASSWORD>@<host>:5432/commerce`). Only LISTEN uses it.
3. Leave `DATABASE_URL_OWNER` as it is (migrations and the `media:*` scripts use it).
4. Redeploy the worker. In the boot log, the error `database role bypasses RLS` must be gone.
   Then check that the next sweep runs log normally: `outbox relayed`, the shipping tracker, and
   `store credit expired` when there is credit to expire.
