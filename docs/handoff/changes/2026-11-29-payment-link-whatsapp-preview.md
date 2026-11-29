# Send payment link: WhatsApp preview as the customer gets it (#1818)

Branch `fix/payment-link-whatsapp-preview` (from `origin/dev`). No migration.

## Root cause

The "Send payment link" (and every hand-sent order message) dialog previewed WhatsApp with
`renderWhatsapp`, the plain-text copy used only in the channel's test mode, with the custom note
put on top. The real send (`buildPayload`) is the Meta template `draft_invoice`: the body we
submitted (`whatsappTemplateSpec`) with `templateParams` filled, which has no variable for a note.
The dialog also always showed the email-only Subject field and the Email | WhatsApp tabs,
whatever "Send by" said.

## Fix

- `NotificationChannel.preview?(message)` (`packages/notifications/src/types.ts`) returns the
  text as delivered and `carriesNote`. WhatsApp implements it with
  `packages/notifications-whatsapp/src/template-preview.ts` (`whatsappPreview`): template body
  with the same filled variables as the send; test mode returns the plain text with the note.
  `withFallback` keeps the primary's `preview`.
- `previewOrderMessage` / `previewCartRecovery` (`packages/core/src/notifications/preview.ts`)
  take the store's WhatsApp channel (`storeWhatsappChannel` in `packages/api/src/routers/order-messages.ts`)
  instead of a boolean and return `whatsapp` (as sent) plus `whatsappNote`. `chatText` (Open in
  WhatsApp, the merchant's own chat) stays the plain copy with the note.
- `send-message-dialog.tsx`: Send by WhatsApp hides Subject and shows only the WhatsApp preview;
  Both shows the two tabs. Under the custom message a line says when the note cannot go by
  WhatsApp (email only, or not at all when WhatsApp alone). The bubble
  (`components/orders/whatsapp-bubble.tsx`, `lib/whatsapp-bubble.ts`) shows links as short blue
  links (host and path, no token) that open the full link.
- Link target checked: a checkout draft's pay link is its signed order page
  (`/checkout/thank-you/D97?t=`), which shows Pay now / Retry payment while the draft waits for
  payment (`thank-you.tsx`); the invoice page refuses checkout drafts. Correct, unchanged.

## Left for the owner

- WhatsApp wording is the approved Meta template ("order #D97 for ₹… is ready. Pay: <link>"),
  while the checkout draft email says "reminder … waiting for payment". Changing the WhatsApp
  words, adding a reminder variant, or moving the link into a URL button needs a new template
  submitted and approved by Meta; not done here.
- The customer still receives the full signed link in the WhatsApp text (the template carries it
  as a body variable); only the admin preview shortens it.

## Tests

Not run: no clean worktree has `node_modules` and `bun install` was not allowed. Run on dev:
`bun x vitest run test/template-preview.test.ts` in `packages/notifications-whatsapp`,
`bun x vitest run src/lib/whatsapp-bubble.test.ts` in `apps/admin`, then the admin and api
typechecks.

## Checkout draft header: one button + More actions (owner, 29 Nov)

Second commit on the same branch. The checkout draft page header had five buttons; now
"Send payment link" (primary) plus "More actions", the shared order menu
(`lib/order-action-menu.ts`, `ActionMenu compact` with search and group labels, `ORDER_MENU_CLASS`).
New shared action ids, each in the group its kind sits in on the order menus: `copyPayLink`
(Open), `convertDraft` (Payment), `editDraft` (Organise), `deleteDraft` (last, red, keeps its
confirm). Labels in `data/order-actions-menu.ts` + Hindi. `checkout-draft-edit-button.tsx` became
`checkout-draft-edit-dialog.tsx` (the confirm only, opened from the menu). "Mark as paid" for an
open transfer is unchanged.
