# Rust theme actions and what Hono still holds (3 Jan 2027)

Branch `agent-actions` (from `origin/dev` 1884d5537), not pushed. Everything new is **off**: it
runs only while `STOREFRONT_RS_ACTIONS` names the new group `theme`. Nothing was deleted.

## 1. Which `/theme-actions/<name>` Rust answers

Source of truth for the list: `apps/storefront/src/app/-s/[storeId]/theme-actions/[action]/route.ts`
(POST and GET), plus `lib/plain-form-actions.ts`, `lib/account-form-actions.ts` and
`lib/hono-island/actions.ts` that it calls. "Group" is the `STOREFRONT_RS_ACTIONS` word that
switches Rust on; Next keeps its own code as the fallback for every one.

| Action | Method | Rust route (`/rs/actions/...`) | Group | Status |
| --- | --- | --- | --- | --- |
| `cart-add` | POST | `theme/cart-add` | cart | Rust |
| `buy-now` | POST | `theme/buy-now` | cart | Rust |
| `break-add`, `break-buy-now` | POST | `theme/break-add`, `theme/break-buy-now` | cart | Rust |
| `cart` | GET | `theme/cart` | cart | Rust |
| `cart-drawer` | GET | `theme/cart-drawer` | drawer | Rust |
| `island-delivery` | POST | `theme/delivery` | delivery | Rust |
| `address-save`, `address-delete`, `address-default` | POST | `account/address-*` | account | Rust |
| `cart-quantity` | POST | (Next route → `setQuantityAction` → `cart/set-quantity`) | cart | Rust underneath |
| `discount-apply`, `discount-remove` | POST | `discount/apply`, `discount/remove` exist, **Next never asks them** (`lib/discount-actions.ts` has no Rust call) | — | Next |
| **`contact`** | POST | **`theme/contact`** (new) | theme | **Rust (this branch)** |
| **`newsletter`** | POST | **`theme/newsletter`** (new) | theme | **Rust (this branch)** |
| **`island-notify`** | POST | **`theme/notify`** (new) | theme | **Rust (this branch)** |
| **`review-stop`** | POST | **`theme/review-stop`** (new) | theme | **Rust (this branch)** |
| `sign-out`, `reorder` | POST | — | — | Next (account area, left to the account helper) |
| `review-leave`, `order-cancel`, `order-address`, `balance-pay` | POST | — | — | Next (other helpers' areas, not touched) |
| `returns-find`, `returns-resend`, `returns-verify`, `returns-leave` | POST | — | — | Next (returns helper's area, not touched) |
| `cod-answer` | POST | — | — | Next (needs `answerCodConfirmation`: order cancel + stock) |
| `newsletter-confirm` | POST | — | — | Next (needs `confirmNewsletterSignup` + `enrolSubscriber`: consent, tags, welcome automation) |
| `unsubscribe`, `resubscribe` | POST | — | — | Next (needs `withdrawAllMarketing` / `setMarketingConsent` with the consent history) |
| `track-order` | POST | — | — | Next (needs `orderViewToken` + `rememberOrderPage` cookie swap) |
| `consent` | POST | — | — | Next (cookie banner: consent proof row, `wc_consent`, removes analytics cookies and the stored Meta ad click) |
| `localization` | POST | — | — | Next (`switchMarket`: full `pickMarket`, `rootOf`, `savedChoice`; Rust `market.rs` has only `pick`) |
| `editor-sections` | POST | — | — | Next (theme editor canvas; editor only) |
| `island-add`, `island-buy-now` | POST | — | — | Next, **Hono only**: no Rust or Next page posts them; delete with Hono |
| `market-suggestion` | GET | — | — | Next |
| `recommendations` | GET | — | — | Next (older pages' shim; the store-domain route answers now) |
| `section` | GET | — | — | Next (Liquid static section renderer) |
| `/forms/<slug>/submit` (not under theme-actions) | POST | `forms/<slug>/submit` | forms | Rust |

Counts (theme-actions names, 35 POST + 5 GET = 40): **15 answered by Rust when their group is
on** (11 before this branch: cart-add, buy-now, break-add, break-buy-now, cart, cart-drawer,
island-delivery, 3 address, cart-quantity underneath; + 4 new: contact, newsletter,
island-notify, review-stop), **23 Next-only** (10 of them in other helpers' areas: sign-out,
reorder, review-leave, order-cancel, order-address, balance-pay, 4 returns steps; 2 are
discount-apply/remove whose Rust routes exist but are not wired; 11 left: cod-answer,
newsletter-confirm, unsubscribe, resubscribe, track-order, consent, localization,
editor-sections, market-suggestion, recommendations, section), **2 Hono-only** (island-add,
island-buy-now).

## 2. What was ported (this branch)

All in `apps/storefront-rs/src/actions/`, asked by `apps/storefront/src/lib/storefront-rs/theme.ts`
(`themeActionFromRust`). Every one hands back (`501` + `x-rs-fallback`) **before** a rate limit is
counted or a row written when it cannot be sure to act like Next.

- **`theme/contact`** (`theme_forms.rs`): `submitContact` (`lib/contact-actions.ts`) +
  `parseContactForm` / `saveContactMessage` (`plugin-forms/src/messages.ts`). Same 5 per 10 min
  per store+IP (`ratelimit:contact:ip:<store>:<ip>`), Forms app check, honeypot `contact_website`,
  `contact[...]` key rule (1–80 UTF-16 units, no line breaks, greedy), caps, first 30 other fields
  in JS key order (`JSON.stringify`), `contact_message` row + `contact.message_received` outbox
  event, 303 back with `form_posted=contact|contact_error` exactly as `backTo` builds it
  (`URLSearchParams.set`, path re-read against Next's own URL).
- **`theme/newsletter`** (`theme_forms.rs`): the route's `newsletter` branch → `subscribeAction` →
  `requestNewsletterSignup`. `contact[email] ?? email`, `newsletter:ip` 10/10 min per IP,
  `newsletter:email` 3/day per store+address (limited → "customer", as TS, so nobody learns who
  signed up), zod 4.6 `email()` regex + max 254 after trim/lower-case, the 2-minute resend window,
  the upsert (interests always `[]`: the route copies only the address), the
  `newsletter.confirm_requested` event, `form_posted=customer|customer_error`.
- **`theme/notify`** (`notify.rs`): `islandAction`'s notify branch → `notifyMeAction` →
  `loadStoreSettings` (the whole `BackInStockStoreSettingsSchema`, defaults on any bad field) +
  `createSignup` (+ `variantIsEligible`). `back-in-stock:ip` 10/h, `back-in-stock:email` 5/h with
  `rate_limited:<seconds>`, `invalid` / `not_found` / `preorder` / `race`, dedupe on live signups,
  status by double opt-in, 24-byte base64url tokens, `back_in_stock.confirm_requested`. Next asks
  only after its own `sameOrigin` check. **This removes the one Hono dependency Rust-drawn product
  pages had** (`blocks/product_script.rs` posts `/theme-actions/island-notify`).
- **`theme/review-stop`** (`theme_forms.rs`): `stopReviewEmails` → `openUnsubscribeToken`
  (Rust's existing `token_pages::open_review_unsubscribe`) → `optOutOfReviewEmails`; 303 or
  `{location}` to `/reviews/unsubscribe?t=<encodeURIComponent(token)>&done=1`. Next asks after
  `sameOriginForm` (in `plainFormAction`).
- Outbox: Rust answers `x-rs-outbox: 1` when `submitContact` / `subscribeAction` would have
  nudged; `themeActionFromRust` nudges (`nudgeOutbox`) and drops the header. notify and
  review-stop never nudge (TS does not either).

Tests: `cargo test actions::` → 125 passed (new: `theme_forms::tests::{back_to_like_the_route,
contact_like_parse_contact_form, newsletter_email_like_zod, form_data_like_undici,
uri_component_like_js}`, `notify::tests::{settings_like_the_schema, island_fields}`). Vitest:
`lib/storefront-rs/theme.test.ts` (5) plus the route tests that load the route
(`theme-actions/[action]/*.test.ts`, `lib/cart-add-refusal.test.ts`, `lib/plain-form-actions.test.ts`):
6 files, 89 passed. `tsc` (TS 7) on apps/storefront: clean.

**Not checked against TS on a database.** There is no parity run for these four yet
(`tools/actions_parity/` needs the test database and a running binary; this branch ran no
servers). Next step: a `theme-forms.parity.test.ts` like `cart.parity.test.ts` that posts the same
forms to Next's route and to Rust on twin stores and compares answers, `contact_message`,
`newsletter_signup`, `back_in_stock_signup`, `review_request.opted_out_at` and `outbox_event`.

To switch on (after that parity run): add `theme` to `STOREFRONT_RS_ACTIONS` on the storefront.

## 3. What must move before `apps/storefront-hono` can be removed

Nothing deleted. In order:

1. **Move the signing and breaker code out of `lib/hono-island/route.ts`** (the Rust path uses
   it): `HONO_FORWARD_HEADER` (`x-hono-forward`), `HONO_HOST_HEADER` (`x-hono-host`),
   `honoForwardToken`, `honoForwardNonce`, `honoBreaker`, `type Breaker`, and `sameOrigin`.
   Importers to repoint: `lib/storefront-rs/{action,ask,place-rule,state}.ts`,
   `lib/plain-html/shadow-run.ts`, the theme-actions route (`sameOrigin`). Keep the wire names
   and the HMAC label `hono-forward|…` unless `apps/storefront-rs/src/platform/forward.rs`
   changes in the same commit. Rename `HONO_PREFIX = '/-x'` (`lib/routing.ts`; Rust paths are
   `${HONO_PREFIX}/<store>/rs…`, used in `lib/storefront-rs/route.ts`).
2. **`islandAction`** (`lib/hono-island/actions.ts`, `names.ts`): keep `island-notify` (now also
   Rust behind `theme`) and the `island-delivery` fallback (Rust only behind `delivery`) in a
   neutral module; drop `island-add` / `island-buy-now` (only the Hono island posts them).
3. **Proxy**: drop the Hono branch in `apps/storefront/src/proxy.ts` (`honoPath`, `wantsHono`,
   `honoEnv`, `honoResting`, `honoPreviewMove`, `lock.honoProduct`, the `!hono` terms), then
   `app/-x/[storeId]/products/[handle]/route.ts` (`fetchHonoPage`), `app/api/hono-island/[file]/route.ts`,
   `lib/hono-island/forward.ts`, `state.ts`, the rest of `route.ts` (`HONO_COOKIE` `wc_hono`,
   `honoPreviewLink`, `HONO_RENDER`, `HONO_ISLAND_PATH`, `honoProductHandle`),
   `lib/proxy-moves.ts` `honoPreviewMove`, `lib/storefront-gate.ts` `honoProduct`.
4. **robots**: `'/api/hono-island/'` in `ROBOTS_ALLOW` of `apps/storefront/src/data/seo.ts` and
   `apps/storefront-rs/src/seo.rs` together.
5. **Env and deploy**: `STOREFRONT_HONO_URL`, `STOREFRONT_HONO_TIMEOUT_MS` (`packages/config/src/env.ts`,
   `deploy/docker-compose.prod.yml` incl. the `storefront-hono` service, `deploy/env.production.example`);
   `DOKPLOY_APP_ID_STOREFRONT_HONO` in `deploy/codebuild/buildspec.yml`; `storefront-hono` in
   `deploy/codebuild/deploy-dokploy.mjs`, `detect-changes.sh`, `build-images.sh`. (Live env is
   the owner's; no change made.)
6. **Preview feature**: `delivery.honoProduct` in `packages/core/src/online-store/preferences.ts`
   (keep parsing old JSON or leave an ignored field), `online-store/hono-preview.ts`, the API
   `honoPreview` router (`packages/api/src/routers/hono-preview.ts`, `_app.ts`), MCP catalogue
   `honoPreview.token`, admin `HonoProductCard` / `honoPreviewToken` (admin-spa preferences,
   `apps/admin` preferences page), parity tools in `apps/api-rs/tools/parity*.ts`.
7. **Tests**: repoint mocks of `@/lib/hono-island/actions` and `/route` (theme-actions route tests,
   `cart-add-refusal`, `plain-form-actions`, `cart-frame-proxy`, `storefront-rs/*.test.ts`);
   drop Hono cases in `hono-island/route.test.ts`; `scripts/sweeps/service-layer.test.ts`
   allowlist entries for `apps/storefront-hono/src/*`.
8. Then delete `apps/storefront-hono` and retire `docs/research/2026-11-storefront-hono-pilot.md`.
