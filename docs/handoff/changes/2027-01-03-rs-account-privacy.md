# Rust storefront: account "Your data" page (3 Jan 2027)

Branch `agent-acct`. The account's "Your data" page (`/account/privacy`) is drawn by
`apps/storefront-rs`. The kind is **off by default**: it runs only when `account-privacy` is listed
in `STOREFRONT_RS_PAGES`. It works only on a Blocks theme, answers `no-store` and carries
`noindex, nofollow`, as Next's account layout does.

| Kind | Path | Rust file | Parity |
| --- | --- | --- | --- |
| `account-privacy` | `/account/privacy` | `render/account/privacy.rs` | 6 cases, `gen_account_privacy.tsx` |

The page draws the same as React:
- the copy card (its button is off while a copy request is open or being handled)
- the requests list (newest 20, dates in the store's time zone)
- the delete card at its first step, which is hidden while a deletion request is open

Generator: `tools/page_parity/account_order_stubs/setup.sh <dir>`, then
`bun --no-env-file gen-account-privacy.tsx out.json` in that folder.

## The buttons: the server actions themselves

The page script posts JSON to three new theme actions. Next answers them; the Rust server is not
asked. Each one **calls the page's own server action unchanged** (`lib/privacy-actions.ts`), so
every check stays exactly React's:

| Theme action | Server action | What it keeps |
| --- | --- | --- |
| `data-copy` | `requestDataCopyAction` | session, queue request, revalidate |
| `delete-code` | `requestDeletionCodeAction` | session, rate limit (5 in 10 min), channels, too-soon, no-channel |
| `delete-confirm` (`code`, `note`) | `confirmDeletionAction` | session, the code (invalid, expired, locked), note trimmed to 2,000, sign-out everywhere |

There is no new deletion logic anywhere. Each action's answer comes back as JSON as it is. A
`redirect()` it throws comes back as `{ location }`, read from Next's own digest format:
- signed out: sign in, with the return path
- deletion confirmed: `/account/deleted`, after the action has already cleared the session cookie

Any other error is not caught (as with the server action). The usual same-origin check runs first
(403 otherwise), and a GET gets 405. Code: `lib/account-form-actions.ts` (`privacyJson`).
Test: `theme-actions/[action]/privacy.test.ts`.

The script follows `DeleteAccount`'s steps and confirmations:
1. "Delete my account"
2. The text on what is erased, then "Send me a code to confirm" or "Keep my account"
3. The six digit code box (digits only, max 6) and the optional note. "Delete my account" stays
   off until six digits are in. "Keep my account" goes back to step 1. Errors show in place, and
   the code and note are kept after a wrong code.

The step markup and classes are `DeleteAccount`'s. A Rust test checks the danger classes and that
the confirm button starts off.

## Differences from React (on purpose)

- After "Request a copy" succeeds, the requests list does not gain the new row until the next
  page load. React refreshes the list in place. The button stays off, as React's refreshed page
  leaves it.

## Hand-backs (`x-plain-skip-reason`)

- `privacy:signed-out`: Next sends the shopper to sign in
- `privacy:liquid`, `privacy:staff`, `privacy:template`: as the Orders page
- `privacy:time-zone`, `privacy:date`, `privacy:branding`, `privacy:theme-colour`

## Not checked

- Not run against a real database copy.
- The script was not clicked in a browser, and no real deletion code was sent.
- Not checked: the redirect-to-JSON step inside a real Next server. In the test, `redirect()`
  throws Next 16.5's digest format.
