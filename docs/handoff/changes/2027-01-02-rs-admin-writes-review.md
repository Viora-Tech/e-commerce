# Review of the Rust admin API writes behind `RS_ADMIN_API_WRITES` (2 Jan 2027)

Branch `agent-wreview` (from `origin/dev` at `2e3f02c95`). A security and correctness review of
what api-rs would start doing if `RS_ADMIN_API_WRITES=1` were set on live, done with the
differential-review steps (triage by risk, code reading against TS, blast radius, attacker view).
No servers, no database and no live system were used: every statement below comes from reading
the code and from `cargo test`.

## What the switch covers (and what it does not)

`RS_ADMIN_API_WRITES` (`apps/api-rs/src/next_routes/v1.rs` `API_WRITES_SWITCH`, exactly `1`) gates
only two things, both behind tokens, never the admin's own `/api/rpc`:

1. **MCP `runAction` of a `write` action** (`next_routes/mcp.rs` `run_action`). The MCP catalogue
   (`mcp.json`, generated 1 Jan by `tools/mcp_gen.ts` from `action-catalogue.ts`) has 1,276 actions:
   531 read, 566 write, 179 sensitive. Of the 566 writes, api-rs routes **562 as writes**
   (`procs::spec`, `write: true`); 4 are not ported (`appearance.setMine`,
   `appearance.setStoreDefault`, `themes.import.shopify`, `dashboard.setTiles`: they hand back).
   `orders.setStatus` and `products.bulk` (`SENSITIVE_WHEN`, mcp.rs:60) always hand back.
   **So 560 write procedures move to Rust.** The 179 sensitive actions (refunds, cancels, deletes,
   payments, staff, billing, domains, MCP & API settings, storeData) keep handing back: TS queues
   them in AI approvals.
2. **14 reads api-rs files as writes**, on MCP `runAction` and on `/api/v1`
   (`store.testStorageConnection`, `metaobjects.variantMetafields`, `orders.draftMarket`,
   `orders.checkoutDropOff`, `orders.sameBoxChoices`, `orders.sessions`,
   `orders.replacementCandidates`, `shipments.label`, `shipments.courierOverview`,
   `shipments.courierPickupPlaces`, `shipments.weightDisputes`, `shipments.productRecharges`,
   `customerPrivacy.request`, `analytics.checkoutDropOff`).

**Total: 574 procedure paths.** Not covered by this switch: `/api/v1` writes (`V1_WRITES`, 637
paths) are gated by the route group `v1-write` in `API_RS_ROUTES`, and the admin's `/api/rpc`
writes are answered by api-rs whenever it sits in front (no env switch; approval ticks and
step-up hand back there). Both share the procedure code reviewed here.

Note: the 3 Jan passbacks note counted 543 writes and 20 "writes api-rs has as reads"; on today's
`dev` those 20 are already `write: true` in `procs::spec`, hence 560.

## What matches TS (checked)

| Check | TS | Rust | Verdict |
| --- | --- | --- | --- |
| Token → member, revoked/expired, member still on the team | `authenticateApiToken` | `v1::authenticate` / `principal_of` (v1.rs:357, :429); expired hands back | same |
| Store scoping / RLS | `withStore` sets `app.store_id` | `run_checked_inner` sets `app.store_id` + `app.actor_name` in the call's transaction; the store is `resolve_store_for_organization(org)` and `store.organization_id` is unique (0007), so it is the grant's store | same |
| Grant areas | `outsideGrant` (read-only area refuses a write) | `outside_grant` (mcp.rs:662) | same |
| "Allow AI clients to make changes" off | `approvalOf` → blocked row | `approval_of` + blocked row | same |
| Permission per procedure | `can(p)` / `canAny`, capped by the token (`holds`) | `Spec.wanted()` + `Scope::can` capped by `scope.token` (scope.rs:60) | **all 560 guards equal** to `docs/api-map.md` (TS's real guards, 25 Dec) or, for the 8 procedures added since (yearRecap.*, forms.custom.*), to the router source; checked by script, see below |
| Procedure with no permission | refuses a token | `Access tokens cannot use this` | same |
| Extra grants (`alsoHeld`) | `orders.edit` + refund route → `orders.refund`; automations growth workflows → marketing grant | `also_needs` (kit_writes_money16.rs:828) and `growth_guard` hand back when missing or ticked | same (a token can never hold `orders.refund`, so such calls hand back) |
| Sensitive by input | `kindForInput`: cancel via `setStatus`, delete via `products.bulk` | both paths always hand back | stricter |
| "Needs approval" ticks | queue in Approvals when the ticked permission matches | any tick on the role hands back (v1.rs:666) | stricter |
| Step-up | skipped for tokens | skipped for tokens | same |
| Audit rows | `recordChange` (`store_activity`, source `api`/`mcp`, ` · via <token>`) + `logTokenCall` (`api_activity`) | each handler's `record_change` (or the module's generic one, e.g. people_writes.rs) with `scope.via`; `log_call` in the same transaction | same; the 34 handlers with no literal `record_change` were spot-checked: `test*` paths (TS skips them too), generic recorders, or refusal-only ports that always hand back on success |
| Queue jobs | `afterCommit` | `run_with_after_commit`, flushed only after the commit | same |
| Row locks on money/stock | — | spot-checked `orders.capture` (order + payment `for update`, no hand-back after Razorpay), `inventory.edit` (`inventory_level … for update`), `orders.edit` | fine |
| zod lengths | zod 4.6 counts code points | `zodish` counts code points since 2 Jan (`zod_len`) | same |
| Rate limit | 120/min per grant, Redis | same key and pipeline; a handed-back hit is removed | same |

## Findings (ranked)

### HIGH 1 — a hand-back after an outside request made TS send it again (fixed)

`mcp.rs` (`origin/dev`) `run_write` :937-957 and the read branch of `run_action` :911-926, with
`v1::run_checked`'s `Check` (v1.rs :640-650): after the procedure ran, the call was rolled back and
**handed back to TS** when (a) a refusal came back and the input was not `{}`/none
(`refusal_back`: `!known_ok`, i.e. almost every real call), (b) any 5xx, or (c) the answer held
something `JSON.stringify` writes differently. The database was rolled back, but anything the
procedure had already sent outside was not, and TS's replay sent it again.

The courier code protects itself against exactly this (`courier_core::changing` turns a
hand-back after a booking request into a plain 400: "The courier was asked, but its answer could
not be read here …"), but the MCP wrapper then turned that 400 back into a hand-back.
Concrete cases with the switch on:
- `orders.createShipment` / `shipments.bulkBook` / `shipments.schedulePickup` /
  `shipments.reship`: booking sent, answer unreadable or a later DB error → TS books a **second
  parcel**.
- `customers.sendEmail`, `orders.sendInvoice`, `orders.sendPaymentReminder`,
  `marketing.campaigns.testSend`, WhatsApp sends: a later refusal → **second message**.
- `orders.capture` / `orders.requestOnlinePayment` / gateway calls: a DB error after the gateway
  answered → TS calls the gateway again (capture is refused the second time by Razorpay, a payment
  link is created twice).

**Fix** (`procs/sent_out.rs`, new): a task-local flag set right before any request that may change
something outside — courier requests inside `changing` (`mark_sent`), every email/WhatsApp send
(`mail::channels::http`), non-GET gateway calls (`pay_net::send`, Razorpay `rzp_call`, refunds in
`kit_writes_money3::send`, autopay `billing2::rzp`), non-GET merchant-service calls
(`outside::safe_send` / `plain_send`). `v1::run_checked_sent` watches the call; once the flag is
set the `Check` is not asked and the outcome stands. MCP answers it itself (`answer_sent`,
mcp.rs:975): a success is shaped as a change's (`SENT_DONE` when TS's shape cannot be copied), a
refusal gets its message and `blocked` row, a 5xx "The action failed." like TS, and a hand-back
from the procedure itself becomes "It was sent, but could not be finished here. Check it in the
admin before trying again." (rows rolled back, never replayed). GETs, AI model calls and storage
are not marked: repeating them changes nothing.
Tests: `sent_out::tests::marks_only_inside_watch_and_only_changes`,
`mcp::tests::answers_after_a_request_went_out_are_never_hand_backs`.

What this costs: in the rare case above, the words of a refusal are Rust's, not TS's zod issue
text. That is the trade the courier code already makes.

### MEDIUM 2 — the same replay risk on `/api/v1` and `/api/rpc` for a procedure's own hand-back (reported, not changed)

A procedure that returns `Out::Fallback` **after** an outside request (outside `changing`) is
replayed by TS on every route (`rpc::fallback` → admin-spa replays). Courier code already avoids
it; I did not find other cases by reading, but it is not enforced. Suggest: in `main.rs`
`run_inner` and `v1::handle`, use `sent_out::watch` and turn a post-send `Fallback` into a 500
with a "check before trying again" message, plus a `gaps` counter. Not in this switch's scope, so
left for the owner to decide.

### MEDIUM 3 — some money/stock writes run for MCP without approval (policy, same as TS)

The catalogue classes these as plain `write` (TS runs them at once too, so not a parity bug):
`orders.capture`, `orders.markImportedPaid`, `orders.requestOnlinePayment`,
`orders.sendPaymentLink`, `orders.setCourierCharge`, `returns.exchange`, `returns.reship`,
`aftercare.settleFee`, `giftCards.update`, `shipments.recordWalletBalance`,
`purchaseOrders.applyCostToSoldLines`, `purchaseOrders.updatePastOrderCosts`, `gstInvoices.issue`,
`gstInvoices.creditNote`, `inventory.edit` / `bulkEdit`, `discounts.*`. With the switch on they
run in Rust at once for any token whose area is `write`. Worth the owner deciding whether
`orders.capture`, `orders.markImportedPaid` and `gstInvoices.creditNote` should join
`SENSITIVE_PATHS` in `action-catalogue.ts` (then re-run `tools/mcp_gen.ts`).

### LOW 4 — no guard that `mcp.json` still matches TS's catalogue

Rust reads kinds (write vs sensitive) from the generated `mcp.json`. If `SENSITIVE_PATHS` /
prefixes change in TS and `mcp_gen.ts` is not re-run, Rust would run a newly sensitive action at
once. Today they match (`action-catalogue.ts` last changed 27 Dec, `mcp.json` generated 1 Jan). A
new TS procedure not in `mcp.json` is refused ("There is no action called …") where TS would run
it: safe, but different. Suggest a check in the release steps (re-run `mcp_gen.ts`, `git diff
--exit-code mcp.json`).

### LOW 5 — behaviour differences that stay

- TS answers "It took longer than 30 seconds …" after `CALL_TIMEOUT_MS`; Rust waits for the call
  (only slow courier bookings could show it).
- A role with any "Needs approval" tick hands every change back (TS queues only ticked ones):
  safe, just more TS traffic for such roles.
- `workflow`-action checks (kit_writes_content9.rs:678) read the role's own `permissions`, not
  the token-capped `can`; TS does the same (`scope.permissions`), and `automations.publish` is
  sensitive anyway.
- Rate-limit hits inside procedures (`heavy.rs`, Inbox, payments test) are counted by Rust and
  again by TS when the call is handed back later in the same procedure: a few extra hits, never
  fewer.

## Added: an optional per-area list

`RS_ADMIN_API_WRITES_AREAS` (v1.rs `API_WRITES_AREAS`, with the switch on): comma-separated MCP &
API areas (`products`, `orders`, `customers`, `inventory`, `discounts`, `content`, `marketing`,
`online_store`, `settings`, `analytics`) whose writes run in Rust; unset or blank means all (so
`RS_ADMIN_API_WRITES=1` alone behaves as before). Other areas hand back. Test:
`v1::tests::write_areas_listed`.

## Recommended switch-on plan

Before: merge this branch; run `tools/mcp_parity.ts` / `tools/v1_parity.ts` with write cases
(both only sent reads so far) and compare `store_activity`, `api_activity` and the changed rows.

Lowest risk first, a few days each, one restart of api-rs per step (quiet hours):

1. `RS_ADMIN_API_WRITES=1`, `RS_ADMIN_API_WRITES_AREAS=analytics,content` (13 + 16 writes: blog,
   pages, metaobjects, report settings; no money, no outside calls except AI drafts).
2. `+marketing,online_store` (105 + 49: campaigns drafts, automations drafts, themes, navigation;
   `marketing.campaigns.testSend` sends one email — watch it).
3. `+discounts,products,customers` (8 + 33 + 54: prices and customer data; check `store_activity`
   before/after values on a few edits).
4. `+settings` (124: shipping, taxes, GST, apps, loyalty, cart upsell settings).
5. `+inventory,orders` last (39 + 125: stock, purchase orders, shipments, courier bookings,
   capture, invoices). Then drop `RS_ADMIN_API_WRITES_AREAS` entirely.

What to watch on live after each step:
- api-rs log lines `runAction … fallback (…)` and `gaps` (Platform → Rust hand-backs): a new
  reason that repeats means a Rust refusal TS words differently; not harmful.
- `[mcp] runAction …: sent outside, then …` and `blocked row not written` (new lines from this
  fix): each one is a call that reached a courier/gateway/mail and then failed; check that parcel
  or message by hand.
- Settings → MCP & API → Activity: one `change` row per call, ` · via <token>` on the store's
  activity row, no doubles.
- Courier panels for duplicate bookings on the days step 5 is on.
- To go back: remove the area from the list (or unset `RS_ADMIN_API_WRITES`); calls hand back to
  Next exactly as today.

## How the numbers were taken

A throw-away script (not committed) parsed every `ROUTES` entry in `apps/api-rs/src/procs`
(1,300 paths) and compared the 566 catalogue writes with `docs/api-map.md`'s guards: 562 routed as
writes, 0 routed as reads, 0 guard differences (the one apparent difference,
`metaobjects.setMetafields`, uses the const `METAFIELD_WRITE` = the same six grants as TS's
`canAny`).

## Checks run

`cargo test` in `apps/api-rs` (shared target dir): 504 passed, 0 failed, 7 ignored (the new tests
included). No TS
was changed, so no TS checks were run.
