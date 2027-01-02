# Rust account pages: the exchange form

**What changed.** The Rust storefront draws `/account/orders/<n>/exchange` on a Blocks theme
(`apps/storefront-rs/src/pages/render/account/forms.rs`, `exchange_html`): React's
`AccountExchangePage` (`ExchangeForm` with `SwapPicker` and `SendBackFields`) inside the account
frame, byte-equal with its server render. `load_exchange` reads what the page reads: the session
shopper's own order (`getCustomerOrder`: its address, the lines' prices and product handles), the
exchange window (`exchangeState`: the return window over `exchange.windowDays`, off for imported
orders; `swapChoices` ported as `swap_choices`, variants at the same price with their option
values and free stock; the fee after `exchangesUsed` across the chain of exchange orders), the
return window (for the "My money back" choice), the rules `sendWhen` / `holdDays` (now parsed in
`warranty::Policy.exchange_rules`) and the saved addresses (`listAddresses`).

The form's state is `account/exchange_form.js`: the item choice, "How many?", the size and colour
buttons (`swapButtons`: the one you have and sold-out ones struck through), "My money back" (goes
to the return form), "Change address" and the saved addresses, courier or self, the pending
button. The request posts JSON to a new theme action `/theme-actions/exchange-request`, read with
`exchangeRequestInput` (`lib/return-request-body.ts`, shape only), which runs
`submitExchangeAction` (every check again: window, units, same price, stock, the shopper's own
address, the rate limit). Same-origin only, the session's shopper only. Sent: the action's
redirect comes back as `{ ok: true, to }`. A size that sold out meanwhile comes back as
`{ ok: false, error, soldOut }`: the script shows React's "… just sold out" box and strikes it
through.

**Differences from React.** After a sold-out answer React also calls `router.refresh()` (fresh
stock for every size); the script only strikes the size that went. Reloading the page gives the
fresh list.

**Routing.** New page kind `account-exchange` (`STOREFRONT_RS_PAGES`; TS `TOKEN_RUST_PAGES`, Rust
`Kind::AccountForm(n, Form::Exchange)`). Opt-in: nothing changes until it is listed.

**Still handed back.** `account-exchange:signed-out`, `:not-found`, `:closed` (exchanges off or the
window not open: Next redirects to the order), `:liquid`, `:staff`, `:template`, and stored values
Rust is unsure of (`:returns-policy`, `:date`, `:time-zone`, `:branding`, `:theme-colour`).

**Checks.** Parity cases in `testdata/account_exchange_cases.json`
(`tools/page_parity/gen_account_exchange.tsx`): `one-line-free`, `two-lines-fee` (two items, size
and colour, fee, return still open, straight away), `free-after-used-no-address` (saved
addresses, Points in the nav). Vitest `theme-actions/[action]/return-request.test.ts` (exchange
part).

**Live.** Returns is off on live. Needs a release (the Next theme action) and `account-exchange`
in `STOREFRONT_RS_PAGES`. Not tried in a browser yet (the script was run against the parity HTML
in happy-dom).
