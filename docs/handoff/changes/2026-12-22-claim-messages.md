# Messages on warranty claims

A back-and-forth thread between the shop and the customer on each warranty claim (owner's choice:
on the claim page plus an email alert).

- Migration 0322 (additive): `claim_message` (store_id, claim_id → return_request, author
  `shop`/`customer`, staff_user_id, body 1-2000 characters, read_by_customer_at, read_by_shop_at),
  RLS by `apply_store_rls()`. Schema in `packages/db/src/claim-message-schema.ts`.
- Core: `packages/core/src/returns/claim-messages.ts` (thread, send, mark read, claim page URL) and
  the pure `claim-message-rules.ts` (`@commerce/core/claim-messages`: limits, status lines). Status
  changes are not stored: approved, refused, received, repaired, replaced, refunded, sent back,
  settled and cancelled come from the claim's own step times and show as small lines.
- Who may read and write: the team through `claimMessages.list/send/markRead` (orders read or
  write); a customer only for a warranty claim on their own order (checked in core against the
  signed-in customer, the same rule as `answerOffer`). A customer can send 5 messages in a row
  with no answer, and 10 per 10 minutes per shopper and per IP.
- Admin: a "Messages" card on the claim page (thread, reply box, "n new replies" chip; opening it
  marks the replies read) and a dot beside the claim number in Orders → Returns while a customer
  reply is unread.
- Shop: a "Messages" section on the claim's page in the account
  (`/account/orders/<n>/requests/<m>`) with the thread, a reply box and "We'll email you when we
  reply." Opening it marks the shop's messages read.
- Email: new template `claim_message` ("Update on your claim R-3"), email only, from the shared
  blocks (quote + "Open your claim" button to the claim page). Outbox event
  `return.message_sent`, one email per message. Shown in Settings → Notifications under Returns,
  on by default. A customer reply does not email the team: there is no staff alert for new claims
  either, so the dot and the chip are the signal.

Checks: core `claim-messages.test.ts` (8), notifications `claim-message.test.ts` (3) and the
package suite, tsc for db, core, api, notifications, admin, storefront; page-styles regenerated.
