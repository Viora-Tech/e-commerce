# Rust storefront: account order page and Store credit page (1 Jan 2027)

Branch `feat/rust-account-2` (from `origin/dev` d1f792e3a). Two more signed-in account pages are
drawn by `apps/storefront-rs`. Each is a kind of its own and **off by default**: it runs only when
listed in `STOREFRONT_RS_PAGES`. Both work only on a Blocks theme, answer `no-store`, and carry
`noindex, nofollow`, as Next's account layout does.

| Kind | Path | Rust file | Parity |
| --- | --- | --- | --- |
| `account-order` | `/account/orders/<n>` (1–9 digits, no leading zero) | `render/account/order.rs` (+ `warranty.rs`) | 10 cases, `gen_account_order.tsx` |
| `account-store-credit` | `/account/store-credit` | `render/account/store_credit.rs` | 10 cases, `gen_account_store_credit.tsx` |

Generators: `tools/page_parity/account_order_stubs/setup.sh <dir>`, then
`bun --no-env-file gen-account-order.tsx out.json` or `gen-account-store-credit.tsx out.json` in
that folder. The output is the `testdata/*.json` the Rust tests read.

## Order page (`account-order`)

Rust draws everything the page shows when no form or client part is needed:
- the head (pills, placed date, Buy again)
- the cancelled and failed-delivery notices
- the step bar, tracking (up to 5 scans, expected day, courier link), parcels, items
- the summary (with GST rows)
- the address and payment card, with the label from the checkout methods
- the help panel's Return and Warranty claim blocks (available or not, with reasons)
- the plain Returns card (window line, start link, `?return=sent`)
- `?reorder=none`

Buy again posts to `/theme-actions/reorder`, as the Orders page's cards already do.

Access works as `getCustomerOrder` does: the order must have this number, belong to the
`wc_customer` session's shopper and not be a draft. Otherwise Rust hands back
`account-order:not-found`, and Next answers with its own 404. A signed-out visitor gets
`account-order:signed-out`, and Next redirects them to sign in.

The return window and warranty cover are ported in `warranty.rs`:
- `ReturnPolicySchema` read field by field
- `returnEligibility`
- `warrantyState` with `aftercareRuleFor`
- `firstOrderOf` for the original purchase date
- `warrantyEndsAt`, with the `@commerce/dates` day maths checked against TS under bun

These parts hand back to Next (`account-order:*`):

| Reason | Why |
| --- | --- |
| `self-service` | Cancel or Change address could show: client forms on server actions |
| `exchange` | Exchanges are on (the exchange window is not ported) |
| `requests` | The order has an exchange or warranty claim (`RequestsCard`) |
| `returns-list` | The order has a return (`ReturnsCard` list and timeline) |
| `reviews` | Reviews app installed, the order is delivered and not cancelled: "Leave a review" is a client sheet |
| `balance` | A deposit pre-order with a balance owed (`BalanceDue`) |
| `order-links` | Affiliates installed, or an issued GST document: signed links Rust does not mint |
| `tracking-more` | More than 5 scans (React's "Show all updates" toggle) |
| `methods` | The checkout methods need a staff session |
| `liquid`, `staff`, `template` | Same as the Orders page |
| `date`, `time-zone`, `gst`, `estimate`, `returns-policy`, `branding`, `theme-colour` | A stored value Rust is not sure it reads exactly as TS does |

`thank_you/load.rs` now shares `parcel_views` with the order page. Its behaviour did not change.

## Store credit page (`account-store-credit`)

Rust draws the balance card, the history with each line's words, day and "use by" day, and the
"Show older" paging (`?show=`, `shownFrom`/`accountHistory`). These hand back:
- `store-credit:show`: a `?show=` value that is not plain digits (JavaScript's `Number` may read
  it another way)
- `signed-out`, `liquid`, `staff`, `template`, `time-zone`, `branding`, `theme-colour`

## Checked against real data

Checked on a throwaway copy of the local DB (`createdb -T commerce commerce_acct2`, dropped
afterwards). The TS inputs came from the real core functions (`getCustomerOrder`,
`orderReturnState`, `orderAftercare`, `shopperOrderActions`, `storeCheckoutMethods`,
`shopperStoreCredit`) and were rendered with the React generators. Rust loaded from the same DB
through `load` (the env-gated `db_check` tests: `ACCT_DB_CHECK=<dir>` and a local
`DATABASE_URL`).

Order page, all 64 customer orders of Waimers:
- 60 were byte-equal (HTML and hoisted preloads), with query variants `?reorder=none` and
  `?return=sent` included.
- 4 hand back: 3 for `order-links` (issued GST invoices) and 1 for `returns-list`. Next draws
  those 4 itself.
- Another customer's order, an unknown number and a draft all gave `not-found`.

Store credit page:
- 3 customers × 5 queries, with 14 extra varied lines added to the copy (every kind, expiry days,
  paging), gave 15 byte-equal renders.

Both checks used a placeholder `SETTINGS_SECRET` on both sides, so gateway keys do not decrypt.
With the real secret, the payment label could differ from what was checked.

## Left on Next in the account area (named reasons)

- **Addresses, Profile, Your data (privacy):** the whole page is a client component
  (`AddressBook`, `ProfileForm` + `SecurityCard`, `DataRequests` + `DeleteAccount`). Its controls
  work only after React hydrates, which needs Next's RSC payload. HTML from Rust would have dead
  buttons, and a no-JS rewrite would not match TS. To move them, they first need plain-form
  versions in TS.
- **Returns pages (return, exchange, warranty forms):** client forms (`ReturnForm`,
  `ExchangeForm`, `WarrantyForm`). Returns stay off on live.
- **Request page (`/requests/<n>`):** `ClaimMessages` marks messages read while it renders (a
  write), and `OfferAnswer` is a client part.
- **Points page:** `PointsLoyalty` (client, v2 view) and `BirthdayForm`.

## Tests

- `cargo test --bin storefront-rs`: 426 passed.
- `route.test.ts` (with `plain-html/route.ts` from this branch): 26 passed in wt-spa, files restored byte-exact.
- Not run: `bun run lint:rust`, and localhost with `STOREFRONT_RS_PAGES=account-order,account-store-credit`.
