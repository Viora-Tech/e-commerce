# Rust account pages: one exchange or claim (the request page)

**What changed.** The Rust storefront draws `/account/orders/<n>/requests/<r>` on a Blocks theme
(`apps/storefront-rs/src/pages/render/account/request.rs`). This is React's `AccountRequestPage`
inside the account frame, byte-equal with its server render. It holds:
- `AftercareHead`;
- the "sent" line (`?sent=`);
- where it stands (`requestNow`);
- `OfferAnswer`;
- `RequestSteps`;
- `RequestItemCard`;
- on a claim, `ClaimMessages` (the chat by day, status lines, the reply box);
- "Think this is wrong?", "Track your new item" and "Contact the shop".

`load` reads what the page reads:
- the session shopper's own order (`getCustomerOrder`: number, customer, not a draft);
- the request by its number among the order's exchanges and claims;
- its first line and the wanted size (`swapLines`);
- the live new order (`liveNewOrder`);
- the offered size's title;
- on a claim, the claimed line's cover end (`warrantyState` through `warranty::cover`);
- the item's picture;
- the claim's messages;
- the store's name, contact email and time zone;
- the branding and the Points nav entry.

`view` turns the stored row into `shopperRequests`' view as core does: `aftercareTimeline`,
`feeDue`, the waiting offer, `heldUntil` only with held stock, and the rest. `claimStatusLines` and
`groupByDay` are ported too ("Today", "Yesterday", "14 Dec", "14 Dec 2025", times "10:12 am" in
the store's zone).

**The buttons: the server actions themselves.** The page script (`account/request.js`) posts JSON
to two new theme actions in `ACCOUNT_JSON_ACTIONS` (`lib/account-form-actions.ts`,
`requestJson`). Each calls the page's own server action unchanged, so the session, rate limits,
"whose request is it" and the message checks all stay theirs:

| Theme action | Server action | Sent |
| --- | --- | --- |
| `offer-answer` | `answerOfferAction(requestId, orderNumber, yes)` | `yes` is `true` only for `"true"` |
| `claim-message` | `sendClaimMessageAction({ claimId, orderNumber, requestNumber, body })` | the body as typed, cut only at 4,000 so the action's own 2,000 check answers |

The action's answer comes back as it is (nothing back is `{}`). A `redirect()` comes back as
`{ location }`. Same origin only (403), GET is 405.

The script does what the React parts do:
- **The offer.** "Yes" shows "Sending" and both buttons go off. An error shows in place. On
  success the page reloads, as React's `revalidatePath` re-renders it.
- **The reply.** The characters-left count, Send off while empty. Enter sends; Shift and Enter,
  or Enter while an input method is choosing, does not. "Write a message first.", the error line
  with `aria-invalid` and `aria-describedby`, the spinner while sending, then "Message sent." with
  the box cleared.
- **The chat.** It opens scrolled to the newest entry. After a message it is drawn again from a
  fresh GET of the page itself (React's revalidated server render), and scrolled down.

**Routing.** New page kind `account-request` (`STOREFRONT_RS_PAGES`; TS `TOKEN_RUST_PAGES`
`/account/orders/<n>/requests/<r>`, no leading zeros; Rust `Kind::AccountRequest(n, r)`). It is
opt-in: nothing changes until the kind is listed. Metadata "Your requests", `noindex, nofollow`,
no-store, and the item picture's preload as React hoists it.

**Hand-backs** (`x-plain-skip-reason`):
- `account-request:unread`: the shop wrote on the claim since the shopper last looked. Opening the
  page marks those read (`markClaimRead`), a write Next does. The parity cases still draw the
  "New" mark.
- `:signed-out`, `:not-found` (another shopper's order, a draft, no such request; Next's 404).
- `:liquid`, `:staff`, `:template` (as the order page).
- `:offer`: an offer whose `variantId`, `expectedOn` or `answeredAt` is not a string (or the id is
  not a uuid, which TS would fail on).
- `:date`: an offer day JavaScript might read another way than `YYYY-MM-DD` or ISO.
- `:returns-policy`, `:time-zone`, `:branding`, `:theme-colour`.

**Checks.**
- 12 parity cases in `testdata/account_request_cases.json` (`tools/page_parity/gen_account_request.tsx`;
  `account_order_stubs/setup.sh` now copies in the real `feeDue`, `aftercareTimeline`,
  `CLAIM_MESSAGE_MAX` and `claimStatusLines`, and pins the chat's clock to the case's `now`):
  - exchange just sent (`?sent=1`);
  - offer waiting: wait with a day, no contact email, Points nav;
  - offer of another size (`sent` twice, no picture);
  - on its way with the size held;
  - finished with the new order, the offer step done;
  - cancelled;
  - claim approved with messages over four days, one unread;
  - claim rejected after the test, with the reason and sent back, empty chat;
  - paid repair sent back (UTC);
  - repair fee due;
  - store credit given;
  - claim just sent (`?sent=` empty).
- The stubbed `shopperRequests` and `claimThread` build the view from the stored rows as core
  does, so the Rust view and timeline are checked too.
- Rust tests: `account::request::tests` (parity, offer hand-backs, script data) and the route
  parsing in `routes.rs`.
- Vitest: `theme-actions/[action]/request.test.ts` (what reaches the actions, their answers,
  redirects, refusals) and `lib/storefront-rs/route.test.ts`.
- `request.js` was run against the parity HTML in happy-dom, with `fetch` faked: send,
  "Message sent.", chat refresh, empty message error, an offer error.

**Differences from React.** The page shows no claim photos or video: React's page doesn't either.
After an offer answer the whole page reloads (React re-renders the server parts in place).

**Live.** Returns and claims are off on live. Going live needs a release (the Next theme actions)
and `account-request` in `STOREFRONT_RS_PAGES`. Not tried in a browser or against a real
database copy.
