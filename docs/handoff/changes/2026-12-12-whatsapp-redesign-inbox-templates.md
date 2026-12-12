# WhatsApp app redesign + Inbox template sends (12 Dec 2026)

Owner-approved task, on `dev`. No migration. Meta was never called; every Graph call is
tested with a fake fetch.

## A. Apps → WhatsApp redesign

Reference app: **CK: WhatsApp Marketing & Chat** by Carthike (apps.shopify.com/carthike-recovery,
5.0 from 305 reviews, Built for Shopify). We copied its information architecture: dashboard,
automations (cart recovery, order alerts, COD verification), templates with a phone preview,
storefront chat button, account/connection. We had no access to its admin, so the layouts come
from its listing screens and description, built in our app frame (separate cards with gaps,
shadcn Select and ToggleGroup, no native select).

| CK screen | Ours (path under `/apps/whatsapp`) | File |
| --- | --- | --- |
| Dashboard (onboarding + report figures) | `''` **Home**: setup checklist until done; Performance card (7/30/90 days: sent, delivered, read, replies, failed, sales from carts reminded on WhatsApp, with change against the period before); headline automations; order messages on a phone | `home-page.tsx`, `setup-checklist-card.tsx`, `stats-card.tsx` |
| Automations (cart recovery, order confirmation, shipping alerts, COD verification) | `automations` **Automations**: grouped Cart recovery / Order alerts / Cash on delivery / More, each with On/Off (from `notifications.off`) and template status; the picked one on a phone with **Turn on or off** (Settings → Notifications → that message) or **Abandoned checkouts** | `automations-page.tsx`, `automation-row.tsx` |
| Templates (custom templates) | `templates` **Templates**: search, status filter, list; the picked one beside it on a phone with name, category, language, body, values, Meta's reason, Copy body, Submit to Meta; Submit all not submitted stays | `templates-page.tsx`, `template-detail-card.tsx`, `phone-preview.tsx` |
| Reports | `messages` **Message log** (unchanged page) | `messages-page.tsx` |
| Storefront chat button | `chat-widget` **Chat widget**: how to add the theme's "WhatsApp chat button" section and the product page's "Ask on WhatsApp", the number, replies land in Inbox, button picture; **Open theme editor** (live theme) | `chat-widget-page.tsx` |
| Account | `settings` **Settings**: new **Connection** card (status, number, display name, quality rating, messaging limit, coexistence vs Inbox only, connected with, template language) above Connect with Facebook and the fields | `settings-page.tsx`, `connection-card.tsx` |

- `connect` still opens the old connect page (Settings → Notifications links to it).
- Shared reads: `whatsapp-state.ts` (types, `templatesStep`, `setupComplete`, `automationsOf`,
  `percentOf`, `changeOf`, `TEMPLATE_TONE`). Old `setup-page.tsx` became
  `setup-checklist-card.tsx`; `template-card.tsx` became `template-detail-card.tsx`;
  `shoppers-preview-card.tsx` removed.
- Nav (plugin manifest `packages/notifications-whatsapp/src/plugin.ts`): Home, Automations,
  Templates, Message log, Chat widget, Settings.
- Copy: new `apps/admin/src/data/whatsapp-home.ts` + Hindi `data/hi/whatsapp-home.ts`.
- Server (small): `whatsappSetup` now also returns `connection` (verifiedName, quality, limit,
  coexistence, account status, language), `automations` (`off`, `recoverAbandoned`) and
  `storeName`. New `platformApps.whatsappStats({ days: 7 | 30 | 90 })`
  (`packages/api/src/services/whatsapp-stats.service.ts`): counts from the `notification` log;
  replies = shopper messages in WhatsApp Inbox threads; recovered = non-draft, non-cancelled
  orders whose `cart_id` got a sent WhatsApp `checkout_recovery`. MCP: `whatsappStats` is a read.
- Quality and limit only show once Meta reported them (signup reads quality; the
  `phone_number_quality_update` webhook writes both); otherwise "Not reported yet".

## B. Inbox: send an approved template after the 24-hour window

- Core: `STAFF_MESSAGE_KINDS` gains `template` (the DB already allowed it). `StaffSendSchema`
  takes `template: { name, language, variables[] }`; `body` is the filled-in text the thread
  shows. `assertWhatsappSendable`: a template is allowed on a WhatsApp thread **whatever the
  window**; free text is still refused outside it (`WHATSAPP_WINDOW_CLOSED`); a template on a
  non-WhatsApp thread is refused (`WHATSAPP_TEMPLATE_ONLY_ON_WHATSAPP`); empty values are
  refused. Stored `sending` with the same `inbox.whatsapp_reply` outbox row.
- Worker run (`whatsapp-send.ts`): a `template` message is sent with the channel's new
  `sendTemplate` (`WhatsappChannel.sendTemplate` posts `buildTemplatePayload`); text replies
  unchanged. A channel without `sendTemplate` fails the message for good.
- Pure helpers `packages/core/src/inbox/whatsapp-template-fill.ts` (client barrel):
  placeholders, `suggestTemplateVariables` (name after "Hi/Dear…", order number after
  "order/#", store name after "from/team…", else `{{1}}` = first name), completeness, preview.
  Server facts `inboxTemplateFacts` (`whatsapp-templates.ts`): customer or WhatsApp contact
  name, latest order number (only with orders access), store name.
- API `inbox.whatsappTemplates({ id })` (INBOX_REPLY): the WABA's APPROVED templates (same
  `whatsappTemplates` service the Growth picker uses; `approvedTemplates` drops pending,
  rejected, paused) plus the facts.
- Admin: `whatsapp-template-bar.tsx` above the composer when the window is closed ("24-hour
  window closed · send a template", **Choose template**); `whatsapp-template-dialog.tsx`
  (shadcn Select, value inputs prefilled, WhatsApp bubble preview, Send template). The thread
  shows a "Template · name" label on such messages. The window reopens on the customer's reply
  (existing inbound logic). Notes still work while the window is closed.
- Not checked against Meta: whether the template exists/approved is Meta's answer at send time
  (the message then shows Failed with Meta's reason). The body stored is what the browser sent.

## Tests

- `packages/core/src/inbox/whatsapp-template-replies.test.ts` (DB): template allowed outside
  the window while text is refused; first message with no customer message; refusals; the job
  sends the template not text; channel without templates fails.
- `packages/core/src/inbox/whatsapp-template-fill.test.ts`: placeholders, suggestions, fill.
- `packages/notifications-whatsapp/test/whatsapp-inbox-template.test.ts`: payload, refusal,
  no phone, approved-only listing.
- `packages/api/test/whatsapp-stats.test.ts` (DB).
- `apps/admin/src/components/apps/whatsapp/whatsapp-state.test.ts`.

Docs: merchant guide `apps/whatsapp.mdx` (six pages, quality, chat widget) and `apps/inbox.mdx`
(sending a template).
