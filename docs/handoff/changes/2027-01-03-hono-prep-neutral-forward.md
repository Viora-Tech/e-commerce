# 3 Jan 2027: Hono prep: the Rust forward, the JSON same-origin check and two fallbacks leave `hono-island`

Branch `agent-hono` (from `origin/dev` 3859ad2a3). Pure refactor: no behaviour, wire value,
env or deploy change; nothing deleted. Steps 1 and 2 of section 3 in
`2027-01-03-rs-theme-actions-and-hono.md`.

## What moved

| Was (`apps/storefront/src/lib/hono-island/…`) | Now (`apps/storefront/src/lib/…`) |
| --- | --- |
| `route.ts` `HONO_FORWARD_HEADER` (`x-hono-forward`) | `rust-forward.ts` `RUST_FORWARD_HEADER` (same value) |
| `route.ts` `HONO_HOST_HEADER` (`x-hono-host`) | `rust-forward.ts` `RUST_HOST_HEADER` (same value) |
| `route.ts` `honoForwardToken` / `honoForwardNonce` | `rust-forward.ts` `rustForwardToken` / `rustForwardNonce` (HMAC label still `hono-forward|<store>|<host>|<nonce>`) |
| `route.ts` `honoBreaker`, `type Breaker`, `BREAKER_FAILURES`, `BREAKER_REST_MS` | `rust-forward.ts` `rustBreaker`, `Breaker`, same constants, plus `type BreakerVerdict` |
| `route.ts` `sameOrigin` | `same-origin-json.ts` `sameOrigin` (beside `same-origin-form.ts`) |
| `actions.ts` `island-delivery` and `island-notify` answers | `theme-action-fallbacks.ts` `themeActionFallback`, `FALLBACK_ACTIONS` |

- `hono-island/route.ts` re-exports the moved names under their old Hono names, so
  `hono-island/forward.ts`, `state.ts` and `route.test.ts` are unchanged.
- `hono-island/actions.ts` `islandAction` keeps `island-add` / `island-buy-now` and hands every
  other action name to `themeActionFallback` (null for an unknown name, as before). The
  theme-actions route still calls `islandAction` last, so all four names answer as before.
- Repointed: `storefront-rs/{action,ask,place-rule,state}.ts`, `ask.test.ts`,
  `place-rule.test.ts`, `plain-html/shadow-run.ts`, and the theme-actions route's `sameOrigin`
  import (import line only). The 7 theme-actions route tests now mock `@/lib/same-origin-json`
  in place of `@/lib/hono-island/route`.
- New `rust-forward.test.ts` pins the header names and the signed token format that
  `apps/storefront-rs/src/platform/forward.rs` reads.
- No guardrail sweep names a moved path (`scripts/sweeps/*` checked by grep).

## Still left (steps 3 to 8 of the removal list)

3. Proxy: drop the Hono branch in `proxy.ts` and its helpers (`honoPath`, `wantsHono`, `honoEnv`,
   `honoResting`, `honoPreviewMove`, `lock.honoProduct`), `app/-x/[storeId]/products/[handle]/route.ts`,
   `app/api/hono-island/[file]/route.ts`, `hono-island/forward.ts`, `state.ts`, the rest of
   `route.ts` (incl. the re-exports added here), `lib/proxy-moves.ts`, `lib/storefront-gate.ts`.
   At the same time: the theme-actions route calls `themeActionFallback` from
   `@/lib/theme-action-fallbacks` in place of `islandAction`, delete `hono-island/actions.ts` and
   `names.ts`, and repoint the `vi.mock('@/lib/hono-island/actions')` lines (7 theme-actions route
   tests, `cart-add-refusal.test.ts`, `plain-form-actions.test.ts`). Rename `HONO_PREFIX` in
   `lib/routing.ts`.
4. robots: `'/api/hono-island/'` in `data/seo.ts` and `apps/storefront-rs/src/seo.rs` together.
5. Env and deploy: `STOREFRONT_HONO_URL`, `STOREFRONT_HONO_TIMEOUT_MS`, the compose service,
   CodeBuild and Dokploy scripts (live env is the owner's).
6. Preview feature: `delivery.honoProduct`, `hono-preview.ts`, the `honoPreview` router, MCP
   catalogue entry, admin `HonoProductCard`, parity tools.
7. Tests: drop the Hono cases in `hono-island/route.test.ts` (move its `honoBreaker` /
   forward-token / `sameOrigin` cases next to `rust-forward.ts` and `same-origin-json.ts`);
   `scripts/sweeps/service-layer.test.ts` entries for `apps/storefront-hono/src/*`.
8. Delete `apps/storefront-hono`; retire `docs/research/2026-11-storefront-hono-pilot.md`.

Comments in `apps/storefront-rs` (`actions/notify.rs`, `pages/render/main_product/notify.rs`)
still name `islandAction` / `lib/hono-island/actions.ts`; point them at
`lib/theme-action-fallbacks.ts` when that code is next touched (another helper owns those files
today). Optional later: rename the wire headers once `platform/forward.rs` changes in the same
commit.
