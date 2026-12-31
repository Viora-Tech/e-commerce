# Plain form posts for the emailed-link pages (31 Dec)

Branch `feat/plain-form-actions` (from `origin/dev`), not pushed. Nothing visible changes: the
React pages still post to their server actions. What is new is a second door to the same code,
so storefront-rs can draw these pages later.

## Why

`/cod/<token>`, `/newsletter/confirm/<token>`, `/unsubscribe/<token>`, `/reviews/unsubscribe`,
`/track-order` and `/returns` worked only through Next server actions
(`<form action={action.bind(null, token)}>` or `useActionState`). A bound argument is sealed
with the Next build's key, so a page drawn by Rust could not make a working form.

## What changed

- `apps/storefront/src/lib/token-page-answers.ts` (new): the bodies of the COD answer, newsletter
  confirm, unsubscribe / resubscribe, stop review emails and track-order lookups, moved out of the
  `'use server'` files unchanged. Each returns where to go next instead of calling `redirect()`.
- `apps/storefront/src/lib/returns-steps.ts` (new): returns steps 1 and 2 (find the order, send /
  resend the code, check the code, leave), moved out of `returns-actions.ts`; they answer reason
  keys and the server actions pick the words as before.
- The server actions (`cod-actions.ts`, `newsletter-actions.ts`, `marketing-actions.ts`,
  `review-email-actions.ts`, `track-order-actions.ts`, `returns-actions.ts`) are now thin
  wrappers: the same redirects, words and states as before.
- `apps/storefront/src/lib/plain-form-actions.ts` (new) + `theme-actions/[action]/route.ts`:
  ten new POST names under `/theme-actions/<name>`, each running the same shared function.
- Tests: `apps/storefront/src/lib/plain-form-actions.test.ts` (46 tests).

## Rules every endpoint keeps

- The store is `x-store-id` from the proxy (`requestStoreId`), never a value from the form.
- Same token checks (core / plugin-reviews HMAC), same rate limits, same answers as the action.
- **Same origin only**: the `Origin` header (or, when a browser sent none, `Referer`) must be this
  host; neither, `Origin: null` or another site answers **403** and changes nothing.
- **GET answers 405** (`Allow: POST`): opening a link never changes anything.
- Plain form: **303** to the page to show next. With `accept: application/json` the answer is
  `200 { "location": "...", ...state }` instead, for a small script.
- Body: `application/x-www-form-urlencoded` (the HTML default) or `multipart/form-data`.
  `token` and `code` are cut at 512 characters.

## Form contracts for Rust pages

All forms are `method="post"`, posted on the shop's own domain. Button words below are placeholders: take them from the same copy files the React pages use (`data/cod.ts`, `data/marketing.ts`, `data/reviews.ts`, `data/track-order.ts`, `data/returns-page.ts`). The token is the one from the
page's URL (path segment, or `?t=` on the review page), put in a hidden field as is.

### COD confirm page `/cod/<token>`

```html
<form method="post" action="/theme-actions/cod-answer">
  <input type="hidden" name="token" value="{token}">
  <button type="submit" name="answer" value="confirm">Confirm order</button>
</form>
<form method="post" action="/theme-actions/cod-answer">
  <input type="hidden" name="token" value="{token}">
  <button type="submit" name="answer" value="cancel">Cancel order</button>
</form>
```

- `answer` must be `confirm` or `cancel` (else 422).
- 303 to `/cod/<token>?done=<confirmed|cancelled|invalid|shipped>`; rate limited: 303 to
  `/cod/<token>` (no `done`). The page reads `done` exactly as the React page does.

### Newsletter confirm `/newsletter/confirm/<token>`

```html
<form method="post" action="/theme-actions/newsletter-confirm">
  <input type="hidden" name="token" value="{token}">
  <button type="submit">Confirm</button>
</form>
```

- Always 303 to `/newsletter/confirm/<token>`; the page then shows confirmed (or invalid) from
  the database, as now. A second press enrols nobody twice.

### Unsubscribe `/unsubscribe/<token>`

```html
<form method="post" action="/theme-actions/unsubscribe">
  <input type="hidden" name="token" value="{token}">
  <button type="submit">Unsubscribe</button>
</form>
<!-- when already unsubscribed -->
<form method="post" action="/theme-actions/resubscribe">
  <input type="hidden" name="token" value="{token}">
  <button type="submit">Subscribe again</button>
</form>
```

- Always 303 to `/unsubscribe/<token>`; the page shows the new state from the database. A token
  for another store or with a bad signature changes nobody. (Mail clients' one-click unsubscribe
  stays on `/api/m/unsubscribe/<token>`, unchanged.)

### Stop review emails `/reviews/unsubscribe?t=<token>`

```html
<form method="post" action="/theme-actions/review-stop">
  <input type="hidden" name="token" value="{t}">
  <button type="submit">Stop review emails</button>
</form>
```

- Always 303 to `/reviews/unsubscribe?t=<token>&done=1` (as the server action; the page shows
  "invalid" for a bad token whatever `done` says).

### Track order `/track-order`

```html
<form method="post" action="/theme-actions/track-order">
  <input name="number" inputmode="numeric" autocomplete="off" required>
  <input name="contact" autocomplete="email" required>
  <button type="submit">Track order</button>
</form>
```

- Found: 303 to the order status page; the order token goes into the order page's httpOnly
  cookie (as `redirectToOrderPage` does), never into the address bar.
- Not found / too many tries: 303 to `/track-order?error=not-found` or `?error=limited`. The Rust
  page shows `trackOrderContent.notFound` / `.limited` for those. (The React page ignores the
  query; it keeps its own state.)

### Return or claim `/returns`, steps 1 and 2

Step 1:

```html
<form method="post" action="/theme-actions/returns-find">
  <input name="number" inputmode="numeric" autocomplete="off" required>
  <input name="contact" autocomplete="email" required>
  <button type="submit">Find my order</button>
</form>
```

- Signed-in owner of the order: 303 to `/returns?order=<number>` (opens without a code).
- Code sent: 303 to `/returns?step=code`; the pending cookie names the order. JSON gets
  `{ location, status: "sent", sentTo, number, itemCount }` (step 2's heading needs `sentTo`,
  `number` and `itemCount`; a plain-form Rust page reads them from the order the pending cookie
  names, or uses the JSON answer).
- Refused: 303 to `/returns?error=<not-found|limited|no-email|too-soon|failed>` (words in
  `returnsPageContent.find.errors`).

Step 2:

```html
<form method="post" action="/theme-actions/returns-verify">
  <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
  <button type="submit">Continue</button>
</form>
<form method="post" action="/theme-actions/returns-resend">
  <button type="submit">Send a new code</button>
</form>
```

- Verify, good code: 303 to `/returns` (the access cookie now opens the order). Wrong:
  303 to `/returns?step=code&error=<invalid|expired|locked|limited|gone>` (words in
  `returnsPageContent.code.errors`; `gone` means find the order again).
- Resend: 303 to `/returns?step=code`, or `&error=<gone|limited>` (code words) /
  `<too-soon|no-email|failed>` (find words).

"Use another order":

```html
<form method="post" action="/theme-actions/returns-leave">
  <button type="submit">Use another order</button>
</form>
```

- Clears both returns cookies; 303 to `/returns`.

## Still only on Next, and why

- **Returns steps 3 to 5** (`sendReturnsRequestAction`: pick items, reason, photos / video,
  review, send) and the uploads (`/returns/files`, already a route). It is a multi-step client
  flow with a JSON input of lines, photos and a variant choice; a Rust page needs a script island
  for it anyway. A JSON twin should validate that input shape on the server first (the action
  trusts TypeScript's type today), so it is left for that island's own change.
- The pages themselves (reading the token, drawing the state) are still React; this change only
  gives their buttons a door Rust can use.

## Checks

- `plain-form-actions.test.ts` 46 passed; `returns-actions.test.ts` and
  `cart-add-refusal.test.ts` still pass (run through a scratch vitest config reading the main
  checkout's node_modules, as `apps/storefront-rs/tools/actions_parity/forms.vitest.config.mts`).
- `components/track-order/track-order-page.test.ts` fails to load under that scratch config
  (its `@commerce/core` mock lacks `CommerceError`, reached through plugin-affiliates when
  packages resolve to source); it mocks `track-order-actions`, so none of this change is in its
  graph. Run it with the normal storefront config on `dev` to confirm.
- Biome clean on every touched file. Typecheck: see the PR / report.
