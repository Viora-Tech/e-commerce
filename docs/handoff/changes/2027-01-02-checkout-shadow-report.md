# Checkout shadow report: Rust against Next, per step (read only)

Branch `agent-shadowrep` (from `origin/dev` 2e3f02c95). No migration, no switch. Nothing changes for
shoppers or stores. This adds a read-only view of the rows the checkout shadows already write, so
the owner can see whether Rust agrees with Next before Rust ever takes a payment.

## Where to look

Platform console → **Rust hand-backs** (`/platform/rust-handbacks`, admin-spa and the Next admin).
A new card, **Checkout shadow: Rust against Next**, sits above the hand-back list. It shows one row
per step:

- the step number and name;
- the counts for today and for the last 7 days: same, differ, not compared, no answer;
- the agreement share over 7 days: same ÷ (same + differ), rounded down, so 100% means every
  compared check matched. The chip is green at 100%, amber from 99%, red below;
- when it was last seen;
- under it, the 5 busiest differences (field and `ts=… rs=…` as logged) and the 5 busiest reasons
  Rust gave no answer.

Days are India days, as `rust_handback.day` is written. "Today" is the IST day so far, not a
rolling 24 hours. "Last 7 days" is today plus the 6 days before it.

**Access.** It is a platform console page: Koomerce staff only (`PLATFORM_ADMIN_EMAILS`, passkey
session), and every open is written to the access log (`checkoutShadow.list`). It is not
store-scoped: `rust_handback` has no store column, and the shadow rows never record a store, so the
numbers cover every store on the server. Adding a store would need a migration and changes to
every shadow writer. That was left out on purpose.

## The steps and their rows

Every shadow writes through `logRow(path, reason)` in
`apps/storefront/src/lib/storefront-rs/place-shadow.ts`. That is one `rust_handback` row per day,
with service `storefront-rs`, path, and reason (cut to 200 characters), counted in `hits`. Each
compared event writes **one tally row** (path = the step). If the two sides differ, it also writes
**one row per differing field** (path = `<tally>:<field>`, reason = both sides).

| Step | Switch | Tally path | Writer |
|---|---|---|---|
| 3 (first shadow) | `STOREFRONT_RS_PLACE_SHADOW` | `place-plan` | place-shadow.ts |
| 8 payment buttons | `STOREFRONT_RS_PAY_SHADOW` | `pay-plan:<action>` (`retry`, `shopper-paid`, `check-qr`, `confirm`, `pay-online`, `pay-another`) | pay-shadow.ts |
| 9 redirect routes | `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW` | `start-plan`, `return-plan`, `recover-plan`, `back-plan` | routes-shadow.ts |
| 10 / 10b checkout page | `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW` | `page-plan` | checkout-page-shadow.ts + checkout-page-compare.ts |
| 11 / 11b Pay press + gateway start | `STOREFRONT_RS_PLACE_ORDER_SHADOW` | `place-order` | place-order-shadow.ts + place-order-compare.ts |

`place` (reasons `placed`, `refused:<code>`, `handback:<why>`, `unknown:<why>`) is Rust really
placing orders (`STOREFRONT_RS_PLACE`, place-rule.ts). It is not a shadow, so the card leaves it
out. It stays in the hand-back list below.

### Reason vocabulary (tally rows)

| Bucket | Reasons | Meaning |
|---|---|---|
| **same** | `same`; step 11: `same:<outcome>` (`order`, `draft`, `refused`, `replay`) | Rust's answer matched what Next did. |
| **differ** | `differs`; step 11: `differs:<outcome>` | They disagree. The fields are in the `<tally>:<field>` rows. |
| **not compared** | `raced` (8, 11: the other side's write had not committed), `rate-limited` (9 back: TS did not ask the gateway), `confirm-failed` (9 return: TS could not ask the gateway), `asked` (8: Rust's plan logged alone, nothing of TS's to compare), `ts-error` (11: TS failed with an error that is not a refusal) | Nothing to compare by design. These are not failures. |
| **no answer** | everything else: `timeout`, `unreachable`, `not-configured`, `status-<n>`, a Rust fallback reason (`x-rs-fallback`, for example a market-priced page), `answer not JSON`, `answer not a plan`, `no plan`, `no decision`, `order not found`, `ask failed: …` | Rust handed back, or the compare could not run. |

### Difference rows (`<tally>:<field>`)

- 3 `place-plan:<order field>`: `ts=… rs=…`. The shopper's contact and note fields are logged as
  `ts=* rs=*`.
- 8 `pay-plan:<action>:<field>`: `ts=… rs=…`.
- 9 `<route>-plan:location`: both `Location`s with tokens and hand-off ids left out. The line also
  carries `status=` (return) or `left=ts/rs` (back). `recover-plan:go`: `ts=<branch> rs=<branch>`.
- 10 `page-plan:<read>`: `ts=… rs=…`. `page-plan:html`: `at=<offset> ts=… rs=…`, or
  `ts=* rs=*` for a signed-in shopper's page.
- 11 `place-order:<field>`: `outcome`, `refusal`, `replay.order`, `money.<key>`, `paymentMethod`,
  `draft.reuse`, `gateway.provider`, `gateway.amountPaise`, and (11b) `start.<leaf>` /
  `params.<leaf>` of the masked gateway start.

## Code

- `packages/core/src/platform/checkout-shadow.ts` (new, pure, `@commerce/core/platform`):
  `CHECKOUT_SHADOW_PATHS`, `shadowVerdict`, `splitShadowPath`, `summarizeCheckoutShadow`,
  `agreementPercent`.
- `packages/core/src/platform/handbacks.ts`: `listCheckoutShadow(owner)`, the read.
- `packages/api/src/routers/platform.ts`: `platform.checkoutShadow` (platformProcedure, no input).
- `apps/api-rs/src/procs/platform_rs.rs`: the same procedure in Rust (same SQL, same access-log
  row). `v1_list.rs` gets its "Access tokens cannot use this" line.
- `apps/admin-spa/src/shared/components/platform/platform-checkout-shadow-card.tsx` (new), shown by
  `platform-handbacks-view.tsx`. The SPA route loader, the SPA page and the Next page also read
  `platform.checkoutShadow`. Copy is in `data/platform.ts`, with Hindi in `data/hi/platform.ts`.

Both servers return grouped rows only: `{ rows: [{ path, reason, today, week, lastAt }] }`, at
most 2,000, tallies first. The admin groups them into steps.

## SQL the owner can run (same numbers)

Per step, today and the last 7 days:

```sql
with r as (
  select path, reason, day, hits, last_at,
         case when path like 'pay-plan:%' then split_part(path, ':', 1) || ':' || split_part(path, ':', 2)
              else split_part(path, ':', 1) end as step,
         path ~ '^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)$' as tally
  from rust_handback
  where service = 'storefront-rs'
    and day > (now() at time zone 'Asia/Kolkata')::date - 7
    and path ~ '^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)(:|$)'
), v as (
  select *, case
      when reason = 'same' or reason like 'same:%' then 'same'
      when reason = 'differs' or reason like 'differs:%' then 'differs'
      when reason in ('raced','rate-limited','confirm-failed','asked','ts-error') then 'skipped'
      else 'no_answer' end as verdict,
    day = (now() at time zone 'Asia/Kolkata')::date as is_today
  from r where tally
)
select step,
  sum(hits) filter (where verdict = 'same' and is_today)    as same_today,
  sum(hits) filter (where verdict = 'differs' and is_today) as differ_today,
  sum(hits) filter (where verdict = 'same')      as same_7d,
  sum(hits) filter (where verdict = 'differs')   as differ_7d,
  sum(hits) filter (where verdict = 'skipped')   as not_compared_7d,
  sum(hits) filter (where verdict = 'no_answer') as no_answer_7d,
  round(100.0 * coalesce(sum(hits) filter (where verdict = 'same'), 0)
        / nullif(coalesce(sum(hits) filter (where verdict in ('same','differs')), 0), 0), 1) as agree_pct_7d,
  max(last_at) as last_seen
from v group by step order by step;
```

The busiest differences over 7 days:

```sql
select path, reason, sum(hits) as hits, max(last_at) as last_seen
from rust_handback
where service = 'storefront-rs'
  and day > (now() at time zone 'Asia/Kolkata')::date - 7
  and path ~ '^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+):'
group by path, reason order by hits desc limit 50;
```

## Tests

- Rust, `apps/api-rs/src/procs/platform_rs.rs`: `checkout_shadow_paths_pick_the_shadow_rows_only`
  and `checkout_shadow_sql_is_read_only_storefront_week`.
- `packages/core/src/platform/checkout-shadow.test.ts` (new, 8 tests): reason buckets, path split,
  the pattern matching the same paths as the split, per-step counts and order, top 5, the
  agreement share.
- `apps/admin-spa/src/shared/components/platform/platform-checkout-shadow-card.test.tsx` (new, 2
  tests, run from `apps/admin`).
- `packages/api/test/platform.test.ts`: the guard test now also calls `platform.checkoutShadow`.
  `cross-store-leak.test.ts` skips it like the other platform calls. Both need the test database
  and were not run here.
- tsc is clean for core, api, admin-spa and admin. biome and `lint:components` are clean on the
  touched files.

## Not verified

- No run against a real database. The SQL was checked by reading it, against the table in
  `0331_rust_handback.sql`.
- The page was not opened in a browser.
