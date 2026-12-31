# UI polish on the core admin screens (31 Dec 2026)

Branch `ui-polish-admin-core`. The "UI polish" rules (`docs/conventions.md`) applied to existing
screens in Home, Orders (with drafts, shipments, returns/claims), Products (with collections,
inventory, purchase orders, gift cards) and Customers (with segments). Class changes only, no
behaviour or copy change, no new animations.

## What looks different

Codes in the mono font, so 0 and O look different (rule 6):

- Product page and variant page: the SKU and barcode boxes.
- Products bulk editor: SKU and barcode cells. Variant bulk bar: the "SKU prefix" box.
- Add products dialog, order edit search, order product filter, inventory list, inventory variant
  picker, stock history dialog title: the SKU.
- Purchase order lines and the receive-serials screen: the SKU ("No SKU" stays in normal text).
- Mark as fulfilled and Edit tracking: the tracking number box.
- Draft order discount dialog: the discount code box (its placeholder stays in normal text).
- Collect payment and "Refunded another way": the payment reference (UTR) box.
- Warranty claim: the serial number box.
- Order conversion card: the affiliate code.
- Customer page business card: the GSTIN box (placeholder stays normal). Customers bulk editor:
  GSTIN cells.

Nothing pushes the page sideways on a narrow phone (rule 4):

- Order page customer card: a very long name or email now cuts off with "…" instead of widening
  the card.
- Order and customer tags, product page collections, bulk AI review keywords and tags: a very long
  chip cuts off with "…" inside the card.
- Customer pickers (draft order, change customer): long emails wrap.
- Email-bounced notice on a customer: a long email wraps.
- "Move email to owner" option in Edit contact: a long email wraps.
- Order delivery steps: a long courier location with no spaces wraps inside its step.
- Add products dialog rows: the price column no longer has a fixed width below the small
  breakpoint, and a long variant SKU cuts off, so rows fit a phone.
- Gift cards page: the three header buttons wrap to a second line on a phone.
- Inventory: the location picker and the default-location chip stack on a phone.
- Home sales goal: while editing, Save and Cancel drop under the box on a phone instead of
  squeezing it.
- Segment preview: the amount never gets squeezed; the hover fill of each sample customer reaches
  past the text, so the avatars line up with the count above (rule 2).
- Bulk ship drawer: the "one courier" picker never gets wider than the drawer.

Labels stay on one line (rule 3):

- Bulk ship drawer rule chips, and "Add pickup address" in Change pickup.

Focus and motion:

- Inventory stock count box: a visible focus ring when reached with the keyboard (rule 15).
- Home latest orders: the row hover and the chip-to-buttons swap settle in 200ms instead of 300ms.
- Open/close arrows (order payment totals, cancellation charge, add products rows, products bulk
  editor) and the segment template arrow stay still when the device asks for reduced motion.

## Found and left (needs a markup or copy change, or the owner's call)

- AWB inside copy sentences ("AWB 123…" on the fulfilled card, cancel label, pickup parcel title,
  RTO card), the discount code in the draft totals note, the serial inside the brand claim
  subtitle, the SKU inside the order line subtitle, gift card "Ending XXXX": the code sits inside
  a copy function, so it cannot be put in mono without splitting the copy.
- Payment reference on the order payment details: `KeyValueList` (shared) has no mono option.
- Inventory counts and the stock count box show low / out of stock by colour only (rule 14).
- AI writer preview and bulk AI review: a newly suggested tag or keyword differs only by colour
  (rule 14); fixing it adds a "+" to the shown text.
- Customers bulk editor: an edited or invalid cell is shown by colour, the error only in a hover
  title (rule 14).
- Inventory stock box: the − / + buttons animate their width in every table row (Smooth UI 1).
  Fixing it changes the resting layout of the box.
- Home latest orders at 20rem: the fixed chip slot and amount leave little room for the name.
- Home hero chart reveal (700ms), set-up tick draw and suggestion card reflow (300ms) come from
  the motion spec tokens; left as designed.
- Small icon buttons (size-6 chevrons, chip remove crosses) are under the 2.75rem touch target
  (rule 19); enlarging them changes row heights.
- Plain `<button>`/`<input>` controls still in some files (stock box, add products rows, tag chip
  remove): covered by the lint baseline, swapping them is a bigger change.
