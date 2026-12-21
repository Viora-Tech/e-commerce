# Merchant app: New order, Take payment, Home plus and the alerts card (20 Dec 2026)

Straight on `dev`, app only (`apps/merchant`). No API change, no migration. Every procedure used is
already in the released admin.

## What is new

- `/new-order` (Figma 1391:3024), with `?id=` to go on with a draft. Items by name, SKU or barcode
  scan, customer found or added, address with PIN lookup, delivery from the store's rates or a typed
  charge, an amount or a code off, totals. The draft is saved by Take payment, the "…" menu or the
  question on leaving; it is not saved while typing.
- `/take-payment/[id]` (Figma 1391:3120). Email a payment link, cash on delivery, already paid, and
  Keep the items until tomorrow, 6 pm. Every final button asks once more in plain words.
- Home: the black plus (`home-start.tsx`) and the card while alerts cannot reach the phone
  (`order-alerts-notice.tsx`). The Store and Settings rows say when the phone blocks alerts.

## How a double is kept out

- `use-save-draft.ts`: without an id `saveDraft` makes a new draft every time, so after a lost
  answer the newest staff drafts are searched for the same contents first.
- `use-take-payment.ts`: the draft is read before each call. After a lost answer the store is asked
  what happened; until that is known only "Check again" is offered. The emailed time is read from
  `orders.listDrafts` (`invoiceSentAt`), the only place that has it.
- Already paid is two calls: `convertDraft`, then `collectPayment` for what is left. If only the
  second fails, the page offers just that one again.

## Good to know

- `lib/draft-form.ts` holds the rules (tested). What the app does not show (payment terms, GST
  billing, note, store credit, custom items, a line's own price) is kept when it saves a web draft.
- A draft saved before its delivery charge is known is stored with no charge, and shows "Free" when
  it is opened again.
- Addresses abroad can be used but are changed on the web.
- Not tried on a phone or against a server yet.
