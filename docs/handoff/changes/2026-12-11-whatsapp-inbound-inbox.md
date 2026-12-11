# WhatsApp: customer messages land in Inbox

Straight on `dev` (owner's rule). No migration: `inbox_message.external_id` /
`delivery_status` and `inbox_conversation.session_expires_at` already existed (reserved for v2
channels).

## What changed

- **New** `packages/core/src/platform-apps/whatsapp-inbound.ts`:
  - `whatsappIncomingMessages(change)` reads `value.messages[]` of a `messages` webhook, with the
    customer's name from `value.contacts[]` and `metadata.phone_number_id`. Types: text; image,
    video, audio, document, sticker (body `[Photo] caption` etc., payload `media: { id, mimeType,
    filename, sha256 }`, not downloaded); location; contacts; interactive button/list replies and
    template quick-reply `button` (body = title tapped); `unsupported` (131060) →
    `[Message not supported]`. Reactions are skipped (an Inbox message cannot hold one).
    `context.id` is kept as `payload.replyTo`.
  - `saveIncomingWhatsappMessages` saves each through `appendMessage` (the one Inbox writer) as
    a `shopper` message with `clientId: wa:<wamid>` and `externalId: <wamid>` in the store's
    latest WhatsApp thread for that wa_id (same key and thread as echoes and history, so Meta
    retries and history chunks never duplicate). New thread → open; closed → reopened; blocked
    → nothing saved. Name and encrypted phone fill in when missing. Unread, preview, last
    message time and the staff push (`inbox.message_received`) move exactly as for a
    storefront chat. `session_expires_at` = last customer message + 24 h (the reply window).
    Messages to a `phone_number_id` other than the store's saved one are skipped.
  - `applyWhatsappInboxReports`: delivered / read / failed reports set
    `inbox_message.delivery_status` on staff or AI messages with that WhatsApp id (no downgrade
    from read to delivered).
- `packages/core/src/inbox/messages.ts`: `appendMessage` takes an optional `externalId`.
- `packages/core/src/platform-apps/meta-callbacks.ts`: `handleMetaWebhook` saves incoming
  messages and inbox reports next to the existing handlers (account updates, notification /
  campaign delivery reports, STOP opt-outs, echoes, history, contacts — all unchanged), and
  takes an optional `publishInbox` callback that gets `messageEvents` after the store's
  transaction commits.
- `apps/worker/src/platform-webhooks.ts` + `index.ts`: the worker passes its Redis connection
  (`inboxPublisher`) so the staff inbox updates live.

## Not done, on purpose

- The AI agent is **not** queued for WhatsApp messages: its answers are stored in Inbox only and
  nothing sends them to WhatsApp, so the customer would never see them.
- No customer linking by phone: Inbox links a customer only by storefront sign-in today.
- **Replies from our Inbox do not go to WhatsApp.** `staffSend` only stores the message; there
  is no Cloud API send for Inbox threads and the composer knows nothing about channels or the
  24-hour window. Building it needs: a send in the worker with the store's WhatsApp token and
  phone number id, saving the returned wamid as `external_id` (reports then land via
  `applyWhatsappInboxReports`), and a composer state "Template needed" when
  `session_expires_at` has passed.

## Tests

`packages/core/src/platform-apps/whatsapp-inbound.test.ts` (no database: `appendMessage` and the
transaction are faked). DB-backed `whatsapp-coexistence.test.ts` and `whatsapp-reports.test.ts`
were not run (Docker off).
