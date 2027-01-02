# Rust storefront: account Points page (3 Jan 2027)

Branch `agent-acct` (from `origin/dev` fdf94649f). The Loyalty points app's account page is drawn
by `apps/storefront-rs` for one kind of shopper. The kind is **off by default**: it runs only
when `account-points` is listed in `STOREFRONT_RS_PAGES`. It works only on a Blocks theme,
answers `no-store` and carries `noindex, nofollow`, as Next's account layout does.

| Kind | Path | Rust file | Parity |
| --- | --- | --- | --- |
| `account-points` | `/account/points` (`?show=<n>`) | `render/account/points.rs` | 10 cases, `gen_account_points.tsx` |

Generator: `tools/page_parity/account_order_stubs/setup.sh <dir>`, then
`bun --no-env-file gen-account-points.tsx out.json` in that folder. The output is
`testdata/account_points_cases.json`. The store credit, addresses and order cases come out
byte-equal with the updated stubs.

## Which shoppers

Only a shopper **outside** the program (`canUseProgram` is false):
- the customer has an excluded tag, or
- the program is paused and the customer is not on the test emails list, or
- the customer is erased or merged.

For a shopper inside the program, React draws the Loyalty v2 cards (`PointsLoyalty`: tier,
rewards, codes, ways to earn, referral). Those are client blocks from `@commerce/blocks/loyalty`.
The page also makes the member row and counts the visit. Rust hands these back as
`points:member`. **So today most shoppers still get Next's page.** Drawing the v2 cards in Rust is
the next step for this page.

## What Rust draws

- The points card: the points, what they are worth, what runs out soon, points on the way and
  the saved birthday.
- The history with "Show older" (`?show=`, as the Store credit page).
- "How you earn points" from the app's numbers.
- "Your birthday" while none is saved and birthday points are above 0.

`pointsSummary` is ported as it is, including the ledger-only points and the soonest day. The
loyalty settings reader (`loyalty.rs`) now also reads the test emails and the four numbers.

## Birthday card

The form keeps React's markup. The page script posts it as JSON to
`POST /theme-actions/birthday-save` (field `birthday`, same origin only). That action runs the
same work as `saveBirthdayAction` for the session's shopper:
- `saveShopperBirthday` in `lib/account-answers.ts`, which the server action now uses too
- `setCustomerBirthday(…, 'shopper')`, so the birthday can still be added only once

The answer is `{ ok: true, birthday }` or `{ ok: false, reason }`. Without a session it is
`{ ok: false, location: '/account/login' }`. A GET gets 405.

The script does what React's state does:
- an empty field shows "Pick your birthday." without a round trip
- the button shows the pending look
- `invalid` shows "Pick your birthday."; any other refusal "Could not save. Try again."
- on success it reloads the page, as `revalidatePath` redraws it

Next answers this action (the Rust server is not asked).
Test: `theme-actions/[action]/birthday.test.ts`.

## Hand-backs (`x-plain-skip-reason`)

- `points:signed-out`: Next sends the shopper to sign in
- `points:off`: the app is missing or its account page is off (Next's 404)
- `points:member`: see above
- `points:liquid`, `points:staff`, `points:template`: as the Orders page
- `points:show`: a `?show=` that JavaScript's `Number` reads its own way
- `points:time-zone`, `points:date`, `points:birthday` (a saved birthday not `MM-DD`)
- `points:branding`, `points:theme-colour`

## Not checked

- Not run against a real database copy. The `summary` arithmetic has unit tests, and it reuses
  the Orders page's `open_lots` / `backed_points` / ledger replay.
- The birthday script was not clicked in a browser.
