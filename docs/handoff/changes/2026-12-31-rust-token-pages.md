# Rust draws the emailed-link pages and the order lookup on a Blocks theme (31 Dec 2026)

Branch `feat/rust-token-pages`: `feat/rust-system-pages` with `feat/plain-form-actions` merged in
(it needs both: the Blocks/Help wiring and the plain POST endpoints its forms post to). Not
pushed. Off until listed: each page has its own `STOREFRONT_RS_PAGES` kind.

| Page | Kind | React page |
| --- | --- | --- |
| `/cod/<token>` | `cod` | `cod/[token]/page.tsx` |
| `/newsletter/confirm/<token>` | `newsletter` | `newsletter/confirm/[token]/page.tsx` |
| `/unsubscribe/<token>` | `unsubscribe` | `unsubscribe/[token]/page.tsx` |
| `/reviews/unsubscribe?t=` | `review-emails` | `reviews/unsubscribe/page.tsx` |
| `/track-order` | `track` | `track-order/page.tsx` (signed out only) |

## What changed

- `apps/storefront-rs/src/pages/render/token_pages.rs` (new): the paths (`TokenPage::of`, exact as
  Next's routes: no trailing slash, case kept), the token checks, the data reads, the words and
  the HTML of each state.
- Forms are plain: `<form action="/theme-actions/<name>" method="post">` with the token (and the
  COD answer) as hidden fields, as `2026-12-31-plain-form-actions.md` describes: `cod-answer`,
  `newsletter-confirm`, `unsubscribe`, `resubscribe`, `review-stop`, `track-order`. States after a
  post: COD `?done=` (role `status`, `shipped` words), review `?done=`, track
  `?error=not-found|limited`.
- Token checks, ported and unit tested against tokens the TypeScript functions made (secret
  `test-secret`, fixed clock): `verifyOrderToken('cod-confirm')` (HMAC over
  `purpose:id.expires`, expiry inclusive to the millisecond), `openToken` (per-purpose key,
  4096 UTF-16 limit, `e` must be a number and ahead), `verifyUnsubscribeToken` (`marketing:`
  key, 22-character MAC), `openUnsubscribeToken` (`k: 'unsub'`, store). Store binding: the
  newsletter, unsubscribe and review tokens must name this store; the COD order and every row
  are read in the store's RLS transaction and with an explicit `store_id`.
- `routes.rs`: `Kind::Token(TokenPage)`; `mod.rs`: Blocks only, no template, embeds judged as on
  a content page, `Cache-Control: no-store` and never `x-rs-cache-ttl`. Head: the system pages'
  title with `noindex` (as `robots: { index: false }`), the lookup's `pageShare` title,
  description and canonical.
- `apps/storefront/src/lib/storefront-rs/route.ts`: `rustPageKind` names the five kinds
  (the three token paths by pattern, one segment); `state.ts` comment; tests in `route.test.ts`.

## Hands back to Next (`x-plain-skip-reason`)

- `<kind>:liquid` (`cod:liquid`, `newsletter:liquid`, `unsubscribe:liquid`,
  `review-emails:liquid`, `track:liquid`): an imported Liquid theme (no sheet for the classes).
- `track:signed-in`: any session cookie (React lists the shopper's orders in the account frame).
- `cod:path` / `newsletter:path` / `unsubscribe:path`: a token segment that does not
  percent-decode to UTF-8.
- `cod:order-id`, `newsletter:signup-id`, `unsubscribe:customer-id`: a token whose signature holds
  but whose id is not a UUID (cannot happen with our signer; TypeScript's query would fail).
- `review-emails:token-array`: `?t=` given more than once (Next passes an array).

## Parity

`testdata/blocks_token_cases.json` (35 cases) from `tools/page_parity/gen_blocks_token_pages.tsx`:
React's real pages with their data helpers stubbed (invalid / expired link = the helper's null;
each COD status and `done` value incl. repeated and empty, cancel hidden, rate-limited = no
`done`; newsletter pending / confirmed; unsubscribe other store, no customer, no or empty email,
subscribed, unsubscribed both ways; review invalid, ask, done, empty done; track idle, not found,
limited; escaping in tokens and emails). **The test changes React's output before comparing**:
each server-action form (`action="javascript:throw ..."` in a server render) gets the plain
form's `action` / `method` and hidden fields the generator's action stubs recorded in render
order, and React's form-replaying `<script>` is dropped (no React runs on Rust's page). Every
other byte of `<main>` is compared as is.

## Known differences

- `/track-order`'s label ids are `_R_2_-number` / `_R_2_-contact` (React's `useId` for the page
  rendered alone); Next's full page has a deeper id. Only the label/input pairing matters.
- Head (title format, share tags) comes from Rust's Blocks head, as for Help; only `<main>` is
  byte-checked.
- `openToken`'s JSON is read with serde: a signed body with a lone-surrogate escape would be
  refused where `JSON.parse` accepts it (our signer never writes one).

## Tests (run 31 Dec)

- `cargo test --bin storefront-rs`: 373 passed, 0 failed, 6 ignored (includes
  `render::token_pages::tests::*`, 8 tests, and `routes::tests::paths`).
- `route.test.ts` (storefront-rs and plain-html) under `bun test`: 39 passed. Not run under vitest.
- Not checked in a browser or against a running server (no dev servers on this machine).

## Merging with `feat/rust-account-pages` (and `-2`)

A trial merge conflicts in `render/mod.rs`, `render/document.rs`, `routes.rs`, `route.ts` and
`route.test.ts`: both branches add a `Kind` variant and add it to the same `matches!` lists,
`page_kind_name`, the document's `Seo` match, `OWN_RUST_PAGES` and the tests' end. Each conflict
is "keep both sides" (add both variants to every list).
