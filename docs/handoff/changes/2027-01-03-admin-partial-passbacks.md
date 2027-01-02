# What api-rs still passes back to the Next admin on its six partial routes (3 Jan 2027)

Branch `agent-passbacks` (from `origin/dev` at `1884d5537`). Follows
`2027-01-03-admin-next-routes-inventory.md`, which listed six routes api-rs answers only partly:
`/api/rpc`, `/api/auth`, `/api/v1`, `/api/mcp/[store]`, the channels callback and the GitHub
webhook. This note lists, from the code, exactly what each one still hands back (`501
x-api-rs: fallback`, replayed on Next by `apps/admin-spa/scripts/serve.ts`), marks each item
**sensitive** (sign-in/session, tokens, payments, webhook signatures, permissions/approvals,
customer data) or **plain**, and says what this branch ported.

Not touched here (another helper owns them): `/api/oauth/*`, `/api/mcp/[store]/download`,
`/api/apps/shopify-import/*` and `procs/kit_writes_shopify_import.rs`.

How the numbers were taken: a throw-away Rust test walked `v1_list.rs` (`V1_READS` 531,
`V1_WRITES` 637, `V1_REFUSED` 166, generated from TS's action catalogue) and `mcp.json`'s
catalogue (531 read, 566 write, 179 sensitive) against `procs::spec` (every procedure api-rs
routes). Hand-back reasons come from the `Out::Fallback` / `rpc::fallback` sites of each module.
The runtime list of what really hands back is `rust_handback` (gaps.rs, Platform → Rust
hand-backs); nothing here was run against a server.

## Counts

| Route | Handed back before this branch | Sensitive | Plain | Ported here | Left plain |
| --- | --- | --- | --- | --- | --- |
| `/api/rpc` | 12 procedures + single GET + input cases | 2 (Shopify install, other helper) | 10 + GET | single GET (405/400), cross-origin 403 | 4 held by owner + 6 shopifyImport (other helper) |
| `/api/auth` | every path but the 17 ported; edge cases of those | all | 0 | — | 0 |
| `/api/v1` | 3 + 14 + 1 + 5 procedures, every GET, expired token, approval ticks | expired token, approval ticks | 17 procedures + GET | 14 reads api-rs files as writes, GET | 3 held + 1 + 5 (below) |
| `/api/mcp/[store]` | every write (566) and sensitive (179) `runAction`, 3 + 14 + 20 reads, 5 proposal tools, `customerDetails` on, expired token, zod wording, batches, non-INR stores | sensitive actions, `SENSITIVE_WHEN`, approval ticks, proposals, `customerDetails`, expired token | writes, 14 reads, zod/batch/non-INR | 543 writes run now, 14 reads | zod issue text, batch with `tools/call`, non-INR read tools, 20 writes api-rs files as reads |
| channels callback | the real connect (Meta / Google / Meta ads) | all (OAuth code exchange, partner tokens) | 0 | — | 0 |
| GitHub webhook | no secret, a report becoming `fixed`, releases with fixed reports | fixed/release (signed delivery that emails/WhatsApps reporters, GitHub API) | no secret (404) | no secret → 404 | env values TS's schema refuses |

## `/api/rpc` (main.rs `run_inner`, `procs::spec`)

- **Not routed at all** (`not ported`): `themes.import.head`, `themes.import.render`,
  `themes.import.shopify` (Liquid theme import) and `marketing.emailTemplates.starters` (MJML
  thumbnails). Plain, but **held on purpose** (owner's decision, `api-rs/docs/remaining.md`).
- **Routed, kept on TS** (`kit_writes_shopify_import::kept_on_ts`, 8): `completeAppInstall`,
  `claimAppInstall` (sensitive: Shopify hmac, signed state, code exchange, sealed grant),
  `createCsvRun`, `preflight`, `status`, `importTraffic`, `settingsPreview`, `importSettings`
  (plain, import engine / Shopify API / file storage). All with the other helper.
- **Single GET** (`rpc_get`): handed back every time. Plain → **ported** (below).
- Input and state cases inside routed procedures (zod shapes Rust cannot prove, approval ticks
  `needs approval (TS queues it)`, step-up from an app session, a file inside a batch, no Redis /
  owner DB / storage): hundreds of `bad_input` / `Out::Fallback` sites across `procs/`; they are
  per-input, not per-procedure, and are counted at runtime in `rust_handback`. Approval queueing
  and step-up are sensitive (permissions); the rest are plain and best picked from
  `rust_handback` by hits.

## `/api/auth` (`ba/routes.rs`)

Ported (17): `get-session` (GET/POST), `sign-out`, `sign-in/email-otp`,
`email-otp/send-verification-otp`, `organization/list`, `organization/set-active`, the 7 passkey
routes, `sign-in/social`, `callback/google`, `sign-in/reviewer-password`. That is every path the
admin, the SPA and the phone app call (`authClient.*` in `apps/admin*`, `lib/session.ts`).
Everything else is `not ported`: Better Auth defaults nobody calls, several already refused by the
admin route (`lib/auth-paths.ts`: organization create, email change, update-user,
list-sessions, account linking, token routes). Edge cases of ported paths hand back too (dev mode
with no email sender, non-ASCII emails, passkey attestation formats other than `none`, custom
scheme redirect URLs, app/bearer sessions, no Redis). **All sensitive** (sign-in/session);
nothing ported here.

## `/api/v1` (`next_routes/v1.rs`, `v1_list.rs`)

Before this branch:
- `V1_READS` not ported (3): `marketing.emailTemplates.starters`, `themes.import.head`,
  `themes.import.render` (held, above).
- `V1_READS` api-rs files as writes (14, `v1: api-rs has it as a write`):
  `analytics.checkoutDropOff`, `customerPrivacy.request`, `metaobjects.variantMetafields`,
  `orders.checkoutDropOff`, `orders.draftMarket`, `orders.replacementCandidates`,
  `orders.sameBoxChoices`, `orders.sessions`, `shipments.courierOverview`,
  `shipments.courierPickupPlaces`, `shipments.label`, `shipments.productRecharges`,
  `shipments.weightDisputes`, `store.testStorageConnection`. Plain → **ported**.
- `V1_WRITES` not ported (1): `themes.import.shopify` (held).
- `V1_WRITES` api-rs has as reads (5, `TS logs it as a change`): `marketing.automations.mode`,
  `markets.suggestions`, `social.captionPreview`, `themes.import.editor`,
  `themes.webPerformance`. Plain; left: TS writes a `store_activity` row for them that the Rust
  read handlers do not, so each needs its handler changed to a write with `record_change` and a
  parity run first.
- Every GET. Plain → **ported**.
- Sensitive, left: an expired token (TS writes the one "token expired" activity row, then 401),
  a role with "Needs approval" ticks on a change (TS may queue it in Approvals).
- Plain, left: no `REDIS_URL` on api-rs, a non-ASCII header TS reads, a body over 4 MiB, any
  method but GET/POST (Next's own 405).

## `/api/mcp/[store]` (`next_routes/mcp.rs`)

Before this branch:
- `runAction` of every **write** (566) and **sensitive** (179) action:
  `changes run (or queue) on TS`. Writes → **ported** for the 545 api-rs routes as writes,
  except `orders.setStatus` and `products.bulk` (`SENSITIVE_WHEN`: cancelling / deleting make
  them sensitive, they always hand back): **543**. Left: the 179 sensitive actions (they queue a
  `runAdminAction` proposal in AI approvals: sensitive), `themes.import.shopify` (held) and 20
  writes api-rs files as reads (`themes.import.editor`, `themes.webPerformance`,
  `products.generateHandle`, `blog.authors`, `salesChannels.testQuery`, `orders.editPreview`,
  `inbox.aiAvailable`, `marketing.automations.mode`, `marketing.campaignPerformance`,
  `marketing.recommendations`, `shortLinks.trend`, `gstInvoices.bulkPrint`, `affiliates.trend`,
  `affiliates.ledgerCsv`, `affiliates.payouts.candidates`, `social.captionPreview`,
  `codRto.orders`, `codRto.returnReasons`, `media.usedIn`, `markets.suggestions`; plain, same
  reason as v1's five).
- `runAction` reads: the same 3 held and 14 filed-as-write as v1 → the 14 **ported**.
- Sensitive, left: `customerDetails` while "Let clients read customer details" is on (customer
  data, email/phone lookup), the five proposal tools while changes are on (`proposeDiscount`,
  `proposeCollection`, `proposePriceChange`, `proposeProductUpdate`, `proposeOrderNote`: AI
  approvals), an expired token.
- Plain, left: a zod failure (TS's issue text: `The input does not fit …` needs zod's messages
  byte for byte), a batch holding a `tools/call` (each call commits its own rows), a body that
  is not plain JSON, the read tools on a non-INR or non-India-time store (currency and date
  formatting), a refusal while TS's zod outcome for the input is unknown, no `ADMIN_URL` /
  `REDIS_URL`, a method Next answers itself.

## Channels callback (`next_routes/channels.rs`)

Left, **sensitive**: with a code and a member, the sales-channel connect (Meta Graph / Merchant
Center discovery, catalog, WhatsApp link, `linkPlatformAccount`, `channel-sync` job) and the Meta
ads connect (token, ad accounts, `meta-ads` job): OAuth code exchange and partner tokens. Plain
but config-only: no `ADMIN_URL` / `SETTINGS_SECRET` on api-rs.

## GitHub webhook (`next_routes/github.rs`)

- No `GITHUB_WEBHOOK_SECRET`: TS answers `404 Not found`. Plain → **ported**.
- Left, **sensitive**: a signed delivery that makes a report `fixed` (GitHub's closing commit,
  then the reporter's email / WhatsApp) and a release with fixed reports (GitHub compare calls,
  notifications): outside calls whose results go into the answer.
- Left, plain/config: a secret shorter than TS's env schema (16), a repository env the schema
  refuses, no Redis, a body `request.text()` would change, repeated/non-ASCII headers, non-POST.

## What this branch ported

**Switch (added at merge).** The MCP `runAction` writes and the 14 listed reads api-rs files as
writes run in Rust only with `RS_ADMIN_API_WRITES=1` (off by default; off, they hand back to
Next exactly as before). Turn it on only after `tools/v1_parity.ts` / `tools/mcp_parity.ts` pass
with those cases. The GET refusals, the cross-origin 403 and the GitHub 404 are not switched.

1. `/api/rpc` single GET (`main.rs` `rpc_get` / `get_answer`, `rpc::strict_get_refusal`): oRPC
   1.15's `RPCHandler` turns on `StrictGetMethodPlugin`; no procedure in `appRouter` is marked
   `method: 'GET'`, so TS answers 405 `METHOD_NOT_SUPPORTED` after decoding `?data=` (a `null`
   there is the 400 "Malformed request"). Rust answers the same for a procedure it lists; a path
   it does not list, a path that is not plain, `data` JSON serde might read differently, or a
   non-empty `meta` hands back.
2. `/api/rpc` cross-origin guard (`main.rs` `cross_origin`): the TS route answers `403
   Forbidden` when `Sec-Fetch-Site` is present and not `same-origin`/`none`
   (`lib/request-site.ts`, against forms posted from a storefront on the admin's site). api-rs
   did not check it on `POST /api/rpc/*`, `__batch__` or the upload route, so with api-rs in
   front a same-site page could act as the signed-in merchant. Now all four check it first, like
   TS. Not a hand-back, but a real gap found while reading; worth a differential review.
3. `/api/v1` GET (`v1.rs`): a listed path goes through the token, rate limit (the hit is kept,
   TS counts it too) and then the same 405/400; `data` Rust cannot read like TS hands back (the
   hit is taken out).
4. `/api/v1` and MCP reads api-rs files as writes (14): run like any read. `record_change`
   already skips every `V1_READS` path, and `v1::run` no longer asks approval for a `V1_READS`
   path (TS's `waitsForApproval` returns early for `isReadPath`).
5. MCP `runAction` writes (543): `run_write` runs the write as the token's member through
   `v1::run_checked` (the same code as `/api/v1` writes: role capped by the grant,
   `record_change` with source `mcp`/`api` and ` · via <token>`, the token's `change` row, no
   step-up, no request headers like TS's `new Headers()`). New `v1::Check`: the answer is shaped
   (`shape_write`) **before** the commit, and a refusal is judged before its after-rollback
   notes run, so any hand-back leaves nothing written and TS's replay is the only run. A refusal
   is answered (`blocked` row + the procedure's message) only when TS's zod parse of the input is
   known to pass; a 5xx (TS logs "The action failed." and throws) hands back. A file answer is
   TS's "Done. It produced the file …; open it from the … admin." MCP reads now use the same
   pre-commit check (they could write: `shipments.label`).
6. GitHub webhook with no secret (`github.rs` `secret_env`): `404 Not found` like TS
   (`loadEnv` drops blank values); a value blank only by non-ASCII whitespace hands back
   (`String.trim` and Rust disagree there).

## Tests

`cargo test --bin api-rs -- next_routes single_get cross_origin` (see the commit messages for the
counts): `single_get_refused_like_strict_get_method_plugin`, `cross_origin_like_request_site`
(main.rs), `blank_secret_like_load_env` (github.rs),
`write_refusals_answered_only_when_ts_words_them_the_same`, `write_answers_shaped_like_ts`
(mcp.rs), plus the existing v1/mcp/github route tests.

## Not verified

- No parity run (no servers or DB here): `tools/v1_parity.ts` and `tools/mcp_parity.ts` should be
  rerun with a GET case, the 14 reads, and `runAction` writes (both harnesses only sent reads
  so far). MCP writes especially: compare `store_activity`, `api_activity` and the changed rows.
- MCP writes: TS stops waiting after 30 s (`CALL_TIMEOUT_MS`) and answers "It took longer …"
  while the change may still finish; Rust waits for the call. Only slow writes (courier
  bookings) could show it.
- GitHub 404 and `/api/rpc` 405 assume TS's `loadEnv` succeeds (any invalid env is a 500 in TS),
  like the rest of the Rust routes.
- The cross-origin guard changes what api-rs answers on dev today (it was not checked): the
  admin SPA sends `same-origin`; the phone app sends no `Sec-Fetch-Site`.
