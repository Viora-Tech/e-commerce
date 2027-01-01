# Rust draws the account's Orders page on a Blocks theme (31 Dec 2026)

Branch `feat/rust-account-pages`, from `origin/dev`. Off until listed: `STOREFRONT_RS_PAGES` must
name `account`.

## What changed

- `apps/storefront-rs/src/pages/render/account/`: `/account` (the account's home, the order list)
  on a Blocks theme. Byte-equal with React's `OrdersPage` inside its `SignedInLayout`
  (`AccountFrame`, `AccountNav`) on 5 cases (`testdata/account_orders_cases.json`, made by
  `tools/page_parity/gen_account_orders.tsx` with the stubs and setup script in
  `tools/page_parity/account_stubs/`). The cases cover no orders, the Active and Completed tabs
  (a tab with nothing in it too), every card button Rust draws (Track order, View order, Get help,
  Leave review), every chip colour, payment lines, store credit to spend, a phone-only shopper
  with HTML in the name, image and sharp-corner branding, and a store in another time zone.
- Sign-in: the page reads the `wc_customer` session exactly as the page pipeline already does
  (`customer::load`, the port of `customerForSession`: token shape, hash, expiry, erased
  shoppers, an encrypted phone decrypted with the settings secret). Signed out it hands back and
  Next sends the shopper to sign in.
- Data, as `OrdersPage` reads it: `listCustomerOrders` (latest 50 non-draft orders, the variant's
  own picture first, `orderThumbnails`, `shopperPayment`, `shipmentState`, open return requests),
  `spendableStoreCredit` (the checkout's port, `actions::checkout::store_credit::spendable`),
  `storeTimeZone`, the Reviews app's written reviews, and the checkout branding
  (`render/account/frame.rs`: the same port as `render/help.rs` on `feat/rust-system-pages`;
  once both are on `dev`, help.rs should use this one).
- Never kept: the answer is always `private, no-cache, no-store, max-age=0` and never gets
  `x-rs-cache-ttl`. Head: `Orders | <store>`, `noindex, nofollow` (the account layout's robots), a
  preload for each card picture as React hoists them.
- Sign out: React's button is a server-action form (`signOutAction`, a build-specific
  `$ACTION_ID_…`). Rust's posts to the new `POST /theme-actions/sign-out`
  (`app/-s/[storeId]/theme-actions/[action]/route.ts`): only from this host (`Origin` must match),
  revokes the session, clears `wc_customer` and `wc_staff_as`, `revalidatePath('/', 'layout')`,
  then 303 to `/`. The HTML differs from React's on purpose here and at Buy again (below).
- Proxy: `isRustPage('/account', kinds)` is true when `kinds` has `account` (exact path; not
  `/account/`, not the sub-pages). Route tests in `lib/storefront-rs/route.test.ts`.

## Hand-back reasons (`x-plain-skip-reason`, shown as `x-rust-fallback: skip:<reason>`)

- `account:signed-out`: no valid session (Next redirects to `/account/login?return_to=/account`).
- `account:liquid`: an imported theme (no Tailwind sheet for the page's classes on Liquid pages).
- `account:staff`: `wc_staff_as=1` (Next's layout draws the "Signed in as … by staff" bar).
- `account:template`: the theme's `account` template is not its plain lone `MainAccount`
  (another section, section settings, a hidden main).
- `account:loyalty-member`: the Loyalty points card would show (Loyalty status on, program live,
  shopper in it) but the shopper has no `loyalty_member` row yet. React's page makes one
  (`ensureMember` in `shopperLoyalty`); Rust never writes on a page view, so Next draws that first
  visit.
- `account:time-zone`, `account:branding`, `account:theme-colour`: a stored value Rust cannot read
  or is unsure of.

## Added later on 31 Dec (branch `feat/rust-account-pages-2`, on top of d2e9a553d)

`feat/rust-account-pages` was checked out in another worktree, so this work is on
`feat/rust-account-pages-2` (it starts from that branch's d2e9a553d); fast-forward the first onto it.

- **Sign out, checked against `signOutAction`** (`theme-actions/[action]/sign-out.test.ts`, 9
  tests). Both run in the same fake Next request scope, with the real `readCustomerToken` /
  `clearCustomerToken` on Next's own cookie classes, and the results are compared whole. They
  match: the same session revoked in the same store (`revokeCustomerSession`, only when there is a
  token), the same two Set-Cookie lines (`wc_customer=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00
  GMT` and the same for `wc_staff_as`: host-only, path `/`, no other cookie touched), the same
  `revalidatePath('/', 'layout')`, the same 303 to `/`. Differences, both on purpose: no `Origin`
  is refused (Next's server actions only log a warning), and a GET answers 404. One difference
  fixed: Next compares the `Origin` with `x-forwarded-host` when a proxy sets it, and the route
  only looked at `host`. `fromThisHost` now takes either (a cross-site form can set neither). The
  store is the route's `[storeId]` (the proxy's rewrite from the hostname; `/-s/...` asked for
  directly is refused by `routeForStore`), the same store as the action's `x-store-id`.
- **Loyalty points app** (`render/account/loyalty.rs`): the nav's Points entry
  (installed and `pages.account`) and the points card (`LoyaltyStatusSummary`: `pages.accountStatus`,
  program live, shopper in the program). Settings are checked field by field as
  `LoyaltySettingsSchema` checks them; one refused field means the defaults, as
  `parseLoyaltySettings` does. Points are `pointsSummary`'s: the `loyalty` store credit lines left
  (the `openLots` replay, unexpired), the never-expiring ones, capped by the spendable balance,
  plus ledger-only points (`replayLedgerLots`). "Rewards ready" is `nextRewardOf` over every
  active reward with its `rewardBlock` (tier, sold out, once per customer, points). 8 new
  byte-equal cases (zero points, some points with every block, one point left, 1,00,000 points,
  card off, nav off, paused, not a member) and unit tests for the settings check, the two
  replays, the ready count and the en-IN grouping.
- **Buy again**: no longer hands back. The card's button is a plain form posting `number` to
  `POST /theme-actions/reorder`, which runs the same work as `reorderAction`: that work moved
  as is into `lib/reorder.ts` (`reorderToCart`), and both the action and the route call it.
  The route takes only a same-origin post with a plain positive number (1 to 9 digits; 422
  otherwise), uses the session's shopper (signed out: 303 to `/account/login`, as `me()`
  redirects) and answers 303 to the place `reorderToCart` names. `reorderLines` only finds the
  shopper's own orders, so a changed number reorders nothing. Tests: `reorder.test.ts`, 8 tests,
  comparing the route with the action (new cart, open cart, a refused line named in the cart
  address, nothing to add, signed out) plus the refusals (another site, no Origin, Origin null,
  bad numbers, GET). New byte-equal case `completed-buy-again`.

## Pages checked and left on Next

- `/account/orders/<n>` (order page): help panel, cancel, reviews sheet, Buy again and the
  self-service actions are client components on server actions.
- `/account/addresses`: `AddressBook` is a client component (add, edit, delete, make default by
  server actions on click); its HTML would be dead buttons without React.
- `/account/orders` redirects to `/account` (Next).

## Will conflict with

- `feat/plain-form-actions` (another helper): it also adds to
  `app/-s/[storeId]/theme-actions/[action]/route.ts` (an import, a `plainFormAction` call before
  `islandAction`, a 405 for its names in GET). This branch adds the `reorder` block before
  `contact`, two imports and the `fromThisHost` change. Different lines, so keep both. Its
  `sameOriginForm` also takes `Referer` when there is no `Origin`; `fromThisHost` does not.

- `feat/rust-more-pages` / `feat/rust-system-pages` (not on `dev` yet): all three touch
  `render/mod.rs` (the Blocks kind list, `no_template`, the `main:` match, the Cache-Control and
  `keepable` lines), `routes.rs` (`Kind`, `template_key`, `liquid_template`, `kind_of`, its
  test), `document.rs` (the `Kind` Seo match) and `storefront-rs/route.ts` (`isRustPage`). Each
  side adds one arm; keep both. In `route.ts`, after `rustPageKind` lands, move `/account` into
  its `OWN_RUST_PAGES` map (`['/account', 'account']`) and drop `ACCOUNT_PAGE`.

## Tests (run 31 Dec)

- `cargo test --bin storefront-rs`: 360 passed, 0 failed, 6 ignored (includes
  `pages::render::account::tests::*` and `pages::routes::tests::paths`).
- `lib/storefront-rs/route.test.ts`: 20 passed under `bun test` in a scratch copy (Bun's
  vitest-compatible runner); not yet run under vitest itself.
- Later on 31 Dec: `cargo test --bin storefront-rs` 366 passed, 0 failed, 6 ignored (11 in
  `pages::render::account`); vitest (a scratch config like `tools/actions_parity`'s, main
  checkout's node_modules read only): `theme-actions/[action]/sign-out.test.ts` 9 and
  `reorder.test.ts` 8 passed, `components/account/account-*.test.ts` 27 passed. Also checked by
  breaking the code: the tests failed.
- Not run: the loyalty SQL against a database (the cases give the page its inputs; the queries
  are only compiled). Sign out and Buy again not clicked in a real browser; check both on
  localhost with `STOREFRONT_RS_PAGES=account`. Not checked against live.

## Regenerating the cases

```sh
apps/storefront-rs/tools/page_parity/account_stubs/setup.sh <scratch dir>
cd <scratch dir> && bun --no-env-file gen-account-orders.tsx out.json
cp out.json <repo>/apps/storefront-rs/src/pages/render/account/testdata/account_orders_cases.json
```
