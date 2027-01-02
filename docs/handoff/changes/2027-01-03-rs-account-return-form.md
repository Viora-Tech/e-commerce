# Rust account pages: the return request form

**What changed.** The Rust storefront draws `/account/orders/<n>/return` on a Blocks theme
(`apps/storefront-rs/src/pages/render/account/forms.rs`, `return_html`): React's
`AccountReturnPage` (`ReturnForm`) inside the account frame, byte-equal with its server render.
`load_return` reads what the page reads: the session shopper's own order (`getCustomerOrder`:
number, customer, not a draft), the store's return rules (`parseReturnPolicy`, now with
`reasons` and `customReasons`), the window (`orderReturnState` / `returnEligibility`, each line's
`returnable` and `why`) and the lines' titles and pictures (`orderLinesWithImages`).

The form's state is `account/return_form.js` (React's state without React): the tick boxes, "How
many", reason, note, photo tiles, the red cards after Send, the pending button. Photos post to a
new theme action `/theme-actions/return-photo`, which runs `uploadReturnPhotoAction` (its rate
limit, types, 2 MB cap, the store's storage); the request posts JSON to
`/theme-actions/return-request`, which reads it with `lib/return-request-body.ts` (shape only)
and runs `submitReturnAction` (every policy check again: window, reasons, quantities, note,
photos held by this shop). Both are same-origin only and act for the session's shopper; the
action's redirect comes back as `{ ok: true, to }` and the script follows it.

React's `useId` ids (`_R_…_`) are computed from the tree (`TreeId`, React's `pushTreeContext`).

**Routing.** New page kind `account-return` (`STOREFRONT_RS_PAGES`; TS `TOKEN_RUST_PAGES`, Rust
`Kind::AccountForm(n, Form::Return)`). Opt-in: nothing changes until it is listed.

**Still handed back.** `account-return:signed-out`, `:not-found`, `:closed` (window not open:
Next redirects to the order), `:liquid`, `:staff`, `:template`, and stored values Rust is unsure of
(`:returns-policy`, `:date`, `:time-zone`, `:branding`, `:theme-colour`).

**Checks.** Parity cases in `testdata/account_return_cases.json`
(`tools/page_parity/gen_account_return.tsx`, stubs via `account_order_stubs/setup.sh`):
`one-item`, `mixed-lines`, `unknown-line`. Vitest `theme-actions/[action]/return-request.test.ts`.

**Live.** Returns is off on live. Needs a release (the Next theme actions) and `account-return` in
`STOREFRONT_RS_PAGES`. Not tried in a browser yet.
