# Warranty claims and free replacements: ten fixes after the first live claim (R-2, #2287 to #2624)

## Claims

- **I already have it**: `requestWarranty` takes `alreadyBack` (staff only; ignored for a customer). In one
  transaction the claim is requested, approved and received, with no restock. `return.requested` is
  written with `notifyCustomer: false` and `return.approved` is not written, because both messages ask
  the customer to wait or to send the item. They get the one "we received it" message. An automation on
  `return.requested` still runs.
- **Several items**: `aftercare.createClaims` makes one claim per piece, all or none. `createClaim` stays for
  the phone app and AI. Each claim sends its own message: they are separate records with their own number.
- Form: `claim-form.tsx` and `claim-piece-card.tsx`. The first covered item is ticked to start.
- **Words**: `returnInfo.kind` reaches the templates, so a claim's new item is a "replacement" in email and
  text. The WhatsApp template id and its variables did not change.

## Order page

- `returns.forOrder` adds `newOrder` (number, latest live parcel) to each return. The page reads it once
  (`useOrderReturns`); the Returns card and the notes under the products (`OrderLineNotes`) share it.
- Badges beside the product name (`requestMarks`): **Replaced** / **1 of 2 replaced**, **Exchanged**, an open
  **Warranty claim** / **Return** / **Exchange**, and **Free replacement** on the new order. Claims on one line add up.
- A ₹0 order with no payment row (`sentFree`) shows **Paid** in both places. A replacement names
  **Free replacement** in place of a method. Display only: the stored method is still `store_credit`.
- `ReplacementChallanNotice` shows the GST invoices app's own challan action, so it is there only while the
  server would make one.
- The Replacement card names the products with no cost saved (`noCostItems`).

No migration.
