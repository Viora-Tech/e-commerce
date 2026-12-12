# WhatsApp: Inbox replies go to the customer on WhatsApp

Straight on `dev` (owner's rule). No migration: `inbox_message.external_id` / `delivery_status`
(free text, no check) and `inbox_conversation.session_expires_at` already existed; the send
error lives on `inbox_message.payload.whatsappError`.

## How a reply travels

1. **Admin** `inbox.send` → `staffSend` (`packages/core/src/inbox/conversations-send.ts`). On a
   `whatsapp` thread, `assertWhatsappSendable` refuses before anything is stored:
   - outside the 24-hour window (`session_expires_at` passed, or null = no customer message):
     `INBOX_WHATSAPP_WINDOW_CLOSED`, "More than 24 hours since the customer's last message. Send
     an approved template instead." (the API maps it to `PRECONDITION_FAILED`; no em dash, per
     the copy rules);
   - product / discount / image cards: "Only text replies can be sent on WhatsApp for now."
   - Notes always pass and never go to WhatsApp.
2. The reply is stored with `delivery_status = 'sending'` and an **outbox row**
   `inbox.whatsapp_reply` `{ conversationId, messageId }` in the same transaction.
3. The **outbox relay** (`packages/core/src/outbox/relay.ts`, sweep every 5 s; admin does not
   nudge it) queues `{inbox}-whatsapp-send` (`enqueueInboxWhatsappSend`, job id
   `inbox-wa-<messageId>`, 4 attempts, exponential backoff from 5 s).
4. The **worker** (`apps/worker/src/inbox-whatsapp-send.ts`, fair per store,
   `QUEUE_LIMITS.inboxWhatsapp` 5 / 2 per store) runs `sendInboxWhatsappReply`
   (`packages/core/src/inbox/whatsapp-send.ts`): loads the message (skips unless staff/AI text,
   still `sending`, no `external_id`), resolves the store's channels with
   `storeNotificationChannels` (same token lookup as order notifications and campaigns) and
   picks the WhatsApp channel that has `sendText`, then calls Meta **outside** any transaction.
   - OK → `external_id = wamid`, `delivery_status = 'sent'`. Meta's delivered / read / failed
     webhooks then land through `applyWhatsappInboxReports` (its rank now treats
     `sending`/`sent` as lowest, so "delivered" moves a `sent` message on; a `failed` report
     now also saves Meta's words on `payload.whatsappError`).
   - Retryable (HTTP 429, 5xx, no answer, Graph codes 1, 2, 4, 80007, 130429, 131000, 131016,
     131056, 133004) with tries left → the job throws, BullMQ retries; nothing is saved.
   - Otherwise, or on the last try → `delivery_status = 'failed'`,
     `payload.whatsappError = { code, message }` (131047 is saved as the window sentence).
   - WhatsApp not connected → failed at once ("WhatsApp is not connected…").
   - After saving, the worker publishes the updated message on the store's Inbox channel; the
     admin's `withMessage` now replaces a message it already has (status updates live).
5. **Client**: `WhatsappChannel.sendText({ to, body })` in
   `packages/notifications-whatsapp/src/whatsapp.ts` (same Graph client as templates). The old
   `post` now wraps `postGraph`, which also answers Meta's error code, HTTP status and
   `retryable` (`graphRetryable`); order notifications and campaigns keep the same
   `{ ok: false, error }` shape. Payload: `{ messaging_product, recipient_type: individual, to,
   type: text, text: { preview_url: true, body } }`.

## Admin

- `ConversationDetail.replyWindowEndsAt` (= `session_expires_at`); pure rule
  `whatsappReplyOpen` in `packages/core/src/inbox/whatsapp-window.ts` (exported from
  `@commerce/core/inbox`), shared by the server and the composer.
- Thread pane: a WhatsApp thread outside the window disables the box with the note
  `composer.whatsappWindowClosed` (notes still work), hides quick-reply chips and suggested
  replies; inside the window a line says replies go to WhatsApp, text only. Product, discount
  and image buttons are hidden on WhatsApp threads (`Composer textOnly`). A live customer
  message reopens the window in the open pane.
- `delivery-status.tsx` in the message footer: Sending / Sent / Delivered / Read / Failed (the
  reason in a tooltip). `InboxMessageView` carries `deliveryStatus`.
- Copy: `data/inbox-conversations.ts` (`thread.delivery`, `composer.whatsappWindowClosed`,
  `composer.whatsappTextOnly`) with the Hindi overlay.

## Not done

- **Templates from Inbox**: no inbox template sender exists (the template pickers are for
  campaigns and automations and need variables per template). The composer shows the note only.
- **Attachments**: the WhatsApp client sends text and templates only, so images and cards are
  refused on WhatsApp threads (no media upload or link send).
- **AI agent**: stays off for WhatsApp. The webhook never queues it, and `runInboxAiReply` now
  skips any non-web thread (`channel_not_web`). If it is switched on later, its message must
  be stored as `sending` with the same outbox row (the send job already accepts `ai` senders).
- A job that throws for another reason (database down) on its last try leaves the message
  `sending`.

## Tests

Run (no database; core with a temporary config without the DB global setup, deleted after):
- `packages/core/src/inbox/whatsapp-send.test.ts` (new): window rule, server refusal, channel
  pick, outcome mapping (wamid, retry while tries left, 131047), the run through a faked seam,
  job id and retry policy.
- `packages/core/src/platform-apps/whatsapp-inbound.test.ts` (still passes).
- `packages/notifications-whatsapp/test/whatsapp-text.test.ts` (new): payload, URL and token,
  wamid, 131047 not retryable, 130429 / 503 / network retryable, old failure shape kept.
- `apps/admin/src/lib/inbox-view.test.ts` (replace-on-update case added).

Written but not run (need Postgres, Docker was off):
- `packages/core/src/inbox/whatsapp-replies.test.ts` (new, DB-backed): staffSend stores
  `sending` with one outbox row (and once on a resend), refuses closed / never-opened windows
  storing nothing, notes stay inside; the job's DB seam saves the wamid once, a delivered
  report moves it on, a final failure lands on the payload.
- Existing: `inbox.test.ts`, `whatsapp-reports.test.ts`, `whatsapp-coexistence.test.ts`, the
  outbox relay tests.
