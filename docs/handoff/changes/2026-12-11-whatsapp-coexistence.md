# WhatsApp coexistence: connect a number that stays on the WhatsApp Business app

Straight on `dev` (owner's rule). Migration `0292_whatsapp_app_sync` (one SECURITY DEFINER
function, no table changes).

## What changed

- **Signup** (`packages/core/src/platform-apps/whatsapp-signup.ts`): `businessApp: true` (set by
  the admin when Meta's session event is `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`) skips
  `/{phone}/register` and the PIN, as Meta's coexistence guide says. `phoneNumberId` is now
  optional: when the event names only the account, the number comes from
  `/{waba}/phone_numbers`. The number's `is_on_biz_app` is read and saved as `onBizApp`.
- **Admin** (`apps/admin/src/lib/facebook-sdk.ts`, `whatsapp-signup-card.tsx`): passes
  `businessApp` from the finish event; the connected account card shows "Contacts from the
  app", "Chats from the app" and Meta's reason when an ask failed. Copy is in
  `data/whatsapp-signup.ts` + Hindi overlay. The SDK still sends `sessionInfoVersion: '3'` (Meta's
  own coexistence example). Since 15 Oct 2026 every session runs as v4, and v4's FINISH events
  carry the same ids, so nothing breaks.
- **One-time asks** (`packages/core/src/platform-apps/whatsapp-app-sync.ts`): right after a
  coexistence signup, `completeWhatsapp` (`packages/api/src/routers/platform-apps.ts`) calls
  `syncWhatsappAppData`. It sends `POST /{phone}/smb_app_data` with `smb_app_state_sync` (contacts)
  and then `history`, once each. State lives in `platform_account.detail`: `coexistence`,
  `appSyncSince`, `contactsSync`, `historySync`, `appSyncAttempts`, `appSyncError` and the request
  ids. If an ask fails, the worker sweep `whatsapp-app-sync` retries it every 10 minutes
  (`apps/worker/src/whatsapp-app-sync.ts`, stores from `stores_with_whatsapp_app_sync_due()`).
  It stops after 24 hours or 6 tries (`gave_up`).
- **Webhooks** (`packages/core/src/platform-apps/whatsapp-app-messages.ts`, wired in
  `meta-callbacks.ts`):
  - `smb_message_echoes`: what the business sends from the app goes into the customer's
    WhatsApp Inbox thread as a staff message.
  - `history`: past chats go into the same threads. New threads made from history start
    closed. A history webhook with `2593109` sets `historySync: declined`. Phase 2 at 100% sets
    it to `done`.
  - `smb_app_state_sync`: contact names fill threads that have no name yet, and set
    `contactsSync: received`.
  - Threads are keyed on `inbox_conversation.external_thread_id` (the customer's wa_id).
    Messages use `client_id = wa:<wamid>` and `external_id = wamid`, so retries and repeated
    chunks are skipped (the existing unique index on conversation + client id).
  - Imported messages never count as unread and never start the AI agent. An older message
    never replaces a newer preview.
  - `131060` in a `messages` webhook only records `lastUnsupportedAt` on the account. Nothing
    fails.

## Tests

- `packages/core/src/platform-apps/whatsapp-coexistence.test.ts` (new, 16 tests: parsing,
  signup without registration, the asks with a mocked Graph API, and the database: Inbox import
  without duplicates, contact names, the retry function). It passes. `platform-apps.test.ts`,
  `whatsapp-reports.test.ts`, `sales-channels/sync.test.ts`, worker `platform-webhooks.test.ts` and
  `sweeps.test.ts` still pass.

## Left to do / for the owner

- Meta App Dashboard → WhatsApp → Configuration → Webhook fields: subscribe `account_update`,
  `history`, `smb_app_state_sync` and `smb_message_echoes` (on top of `messages` and the others
  already on).
- Advanced access to `whatsapp_business_management` and `whatsapp_business_messaging` (App
  Review) is still needed. Until then Meta blocks onboarding with 3441107.
- Live incoming customer messages (`messages` webhook) are still not saved into Inbox, only
  echoes and history. So a live thread shows the business's side until that is built.
- Imported history gets new (time-ordered) message ids, so in a thread that already has live
  echoes, the history appears after them. `created_at` holds the real time.
- Numbers on both the app and the API send at most 20 messages a second. Our send queue is far
  below that today.
