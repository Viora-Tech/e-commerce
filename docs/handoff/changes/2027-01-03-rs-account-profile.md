# Rust storefront: account Profile page (3 Jan 2027)

Branch `agent-acct`. The account's Profile page is drawn by `apps/storefront-rs` while it has no
Security card. The kind is **off by default**: it runs only when `account-profile` is listed in
`STOREFRONT_RS_PAGES`. It works only on a Blocks theme, answers `no-store` and carries
`noindex, nofollow`, as Next's account layout does.

| Kind | Path | Rust file | Parity |
| --- | --- | --- | --- |
| `account-profile` | `/account/profile` | `render/account/profile.rs` | 8 cases, `gen_account_profile.tsx` |

Generator: `tools/page_parity/account_order_stubs/setup.sh <dir>`, then
`bun --no-env-file gen-account-profile.tsx out.json` in that folder. The setup now also points at
the phone picker's packages (`BLOCKS_NODE_MODULES`, `PHONE_NODE_MODULES`; defaults are the main
checkout's `packages/blocks` and `packages/phone` folders).

The phone picker is `React.lazy`. A warm server has it loaded and draws the picker itself, not
the fallback box. So the generator renders once to start the load, waits, then renders the cases.
It stops if a case still shows the fallback.

## When Rust draws it

Only when the page has no Security card:
- `preferences.customerAccounts` has no passkeys switched on, and
- Google, Apple and Facebook sign-in are all switched off, and
- the shopper has no linked sign-in (`customer_identity`).

Rust reads the switches, not whether each provider's app is ready (that needs the server's env).
So a switch that is on but not working still hands back. That is safe: Next draws it.

Otherwise Rust hands back `profile:security`. Passkeys need WebAuthn in the browser.

The mobile number box shows what React's picker shows for an Indian mobile number
(`+91` and 10 digits starting 6 to 9, shown as `98765 43210`). Any other saved number hands back
`profile:phone`.

## The form

The form keeps React's markup (no `action`). The page script posts it as JSON to
`POST /theme-actions/profile-save` (same origin only). That action runs the same work as
`saveProfileAction` for the session's shopper:
- `saveShopperProfile` in `lib/account-answers.ts`, which the server action now uses too
- `updateProfile`, which checks every field again
- `revalidatePath('/account', 'layout')` after a save

Fields: `name`, `phone`, and `acceptsMarketing`, `acceptsWhatsapp`, `acceptsSms` as
`true`/`false`. The answer is `{ ok: true }` or `{ ok: false, errors }`. Without a session it is
`{ ok: false, location: '/account/login' }`. A GET gets 405.

The script:
- keeps each switch's `aria-checked` in step
- shows the pending Save
- shows errors under Name and Mobile number, and `form` errors above Save
- shows "Saved" after a save, as React does

The mobile number is sent as React's picker sends it: `+91` and the digits typed (one leading 0
dropped), or empty. Next answers this action (the Rust server is not asked).
Test: `theme-actions/[action]/profile.test.ts`.

## Differences from React (on purpose)

- The number box does not group digits while typing, and there is no length cap while typing.
  The server still checks the number.
- After a save, the nav's name changes on the next page, not at once.

## Hand-backs (`x-plain-skip-reason`)

- `profile:signed-out`: Next sends the shopper to sign in
- `profile:security`: see above
- `profile:phone`: see above
- `profile:liquid`, `profile:staff`, `profile:template`: as the Orders page
- `profile:branding`, `profile:theme-colour`

## Not checked

- Not run against a real database copy.
- The script was not clicked in a browser.
