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
  then 303 to `/`. This is the one place the HTML differs from React's on purpose.
- Proxy: `isRustPage('/account', kinds)` is true when `kinds` has `account` (exact path; not
  `/account/`, not the sub-pages). Route tests in `lib/storefront-rs/route.test.ts`.

## Hand-back reasons (`x-plain-skip-reason`, shown as `x-rust-fallback: skip:<reason>`)

- `account:signed-out`: no valid session (Next redirects to `/account/login?return_to=/account`).
- `account:liquid`: an imported theme (no Tailwind sheet for the page's classes on Liquid pages).
- `account:staff`: `wc_staff_as=1` (Next's layout draws the "Signed in as … by staff" bar).
- `account:template`: the theme's `account` template is not its plain lone `MainAccount`
  (another section, section settings, a hidden main).
- `account:loyalty`: the Loyalty points app is installed (Points nav entry and points card,
  `loyaltyViewFor`, not ported).
- `account:buy-again`: a card on the open tab would show Buy again (cancelled, or delivered with
  nothing to review): a server-action form with encrypted bound arguments.
- `account:time-zone`, `account:branding`, `account:theme-colour`: a stored value Rust cannot read
  or is unsure of.

## Pages checked and left on Next

- `/account/orders/<n>` (order page): help panel, cancel, reviews sheet, Buy again and the
  self-service actions are client components on server actions.
- `/account/addresses`: `AddressBook` is a client component (add, edit, delete, make default by
  server actions on click); its HTML would be dead buttons without React.
- `/account/orders` redirects to `/account` (Next).

## Will conflict with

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
- Not run: the new `sign-out` theme action has no test (it needs Next's request scope for
  `cookies()`); check on localhost that Sign out on a Rust-drawn `/account` signs out and lands on
  `/`. Not checked in a real browser or against live yet.

## Regenerating the cases

```sh
apps/storefront-rs/tools/page_parity/account_stubs/setup.sh <scratch dir>
cd <scratch dir> && bun --no-env-file gen-account-orders.tsx out.json
cp out.json <repo>/apps/storefront-rs/src/pages/render/account/testdata/account_orders_cases.json
```
