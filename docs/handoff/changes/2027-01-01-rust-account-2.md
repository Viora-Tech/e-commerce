# Rust storefront: account order, Store credit and Addresses pages (1 Jan 2027)

Branch `feat/rust-account-2` (from `origin/dev` d1f792e3a). Two more signed-in account pages are
drawn by `apps/storefront-rs`. Each is a kind of its own and **off by default**: it runs only when
listed in `STOREFRONT_RS_PAGES`. Both work only on a Blocks theme, answer `no-store`, and carry
`noindex, nofollow`, as Next's account layout does.

| Kind | Path | Rust file | Parity |
| --- | --- | --- | --- |
| `account-order` | `/account/orders/<n>` (1–9 digits, no leading zero) | `render/account/order.rs` (+ `warranty.rs`) | 10 cases, `gen_account_order.tsx` |
| `account-store-credit` | `/account/store-credit` | `render/account/store_credit.rs` | 10 cases, `gen_account_store_credit.tsx` |
| `account-addresses` | `/account/addresses` (`?edit=new`, `?edit=<id>`) | `render/account/addresses.rs` | 9 cases, `gen_account_addresses.tsx` |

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

## Addresses page (`account-addresses`) and its plain forms

The page is React's `AddressesPage` (`AddressBook` + `AddressForm`), byte-equal with its server
render, including the form a click on Add or Edit opens: Rust draws it for `?edit=new` or
`?edit=<id>` (one of the shopper's own ids, lower case; anything else opens nothing, like React's
`editing` state). A small page script (`addresses::script`, pushed like the other Blocks page
scripts) does what React's state does: Add / Edit / Cancel (links to those states), Set as default
and Delete (same `confirm`), the State picker (the checkout select's listbox and search), the
default switch, the form's own PIN code and State check, the pending button, and the server's
errors in place.

**Plain forms.** Three new `/theme-actions/<name>` routes (`lib/account-form-actions.ts`), the
plain twins of `saveAddressAction`, `deleteAddressAction` and `defaultAddressAction`. All five run
the same code (`lib/account-answers.ts`). The store comes from the hostname and the shopper from
the session. Same-origin posts only; a bad id gets 422 and a GET gets 405. A plain form gets a 303
to `/account/addresses` (or back to `?edit=…` on errors); a script that sends
`accept: application/json` gets `{location, ok, errors?}`. Signed out goes to `/account/login`.

Form contract, as the React form posts it (it now carries `action="/theme-actions/address-save"
method="post"`, a hidden `id`, and `name="isDefault" value="true"` on the switch; no visible change
on Next, and the order page's "Change address" form is untouched):
`id` (blank = new), `address-<id|new>-name|phone|line1|line2|city|pincode`,
`address-<id|new>-state` (the hidden select), `isDefault=true` when on. Delete and default post
`id` only.

**Rust actions** (`src/actions/account.rs`, `POST /rs/actions/account/address-save|delete|default`).
Next asks them first while `STOREFRONT_RS_ACTIONS` names `account` (`lib/storefront-rs/account.ts`),
then revalidates `/account/addresses` after a success. They do `AddressInputSchema` (zod 4 counts
string length in code points; Rust does too) and the same writes as `createAddress`,
`updateAddress`, `deleteAddress`, `setDefaultAddress` and `syncDefaultSnapshot`. They hand back
(501) a value whose 2000-unit cut would split a surrogate pair, and a body that is neither
urlencoded nor multipart.

Parity on a throwaway copy (`tools/actions_parity/account.parity.test.ts`). Two shoppers get the
same book before each case; compared are status, location, exact JSON text, the books (every
column, and whether each row's `updated_at` moved) and `default_address`. Result: **81 cases equal,
80 done by Rust, 1 handed back (`account:surrogate`)**. Run:
`RS_BIN=… DATABASE_URL=postgres://app:…@localhost:5432/<copy> ACCT_STORE=<store> vitest run --config apps/storefront-rs/tools/actions_parity/account.vitest.config.mts`.

Route test `theme-actions/[action]/address.test.ts` compares the routes with the server actions
over one fake core (7 tests; with reorder and sign-out, 69 pass).

Real data (copy `commerce_acct3`, 10 addresses seeded on 5 of 17 customers: Hindi, emoji, an
unknown state `XX`, lines near 200 characters, a billing default). 42 renders (each customer with
no form open, `?edit=new`, and `?edit=` for their first two addresses) were **42 of 42 byte-equal**,
and Rust's data matched `listAddresses`.

Not checked: the page script in a real browser (it passes `node --check`; its markup is copied
from the React parts). Check it on localhost with `STOREFRONT_RS_PAGES=account-addresses` and
`STOREFRONT_RS_ACTIONS=account` before switching it on.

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

- **Profile, Your data (privacy):** not moved yet (see the reply for the reasons and the plan).
- **Returns pages (return, exchange, warranty forms):** client forms (`ReturnForm`,
  `ExchangeForm`, `WarrantyForm`). Returns stay off on live.
- **Request page (`/requests/<n>`):** `ClaimMessages` marks messages read while it renders (a
  write), and `OfferAnswer` is a client part.
- **Points page:** `PointsLoyalty` (client, v2 view) and `BirthdayForm`.

## Tests

- `cargo test --bin storefront-rs`: 438 passed, 6 ignored (the `db_check` ones need a copy).
- `route.test.ts` (with `plain-html/route.ts` from this branch): 26 passed in wt-spa, files restored byte-exact.
- storefront vitest (theme-actions routes incl. `address.test.ts`, plain-form, `storefront-rs/route.test.ts`): 98 passed in 5 files, run from this worktree with the main checkout's packages (read only).
- Not run: `bun run lint:rust`, `bun run lint:shadcn`, a type check, and localhost with `STOREFRONT_RS_PAGES=account-order,account-store-credit,account-addresses`.
