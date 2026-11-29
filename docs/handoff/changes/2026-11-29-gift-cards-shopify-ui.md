# Gift cards rebuilt to Shopify's screens (29 Nov 2026)

Owner: "copy the exact same UI of Shopify's gift cards". Captured from the old Shopify admin
on 29 Nov (notes and screenshots kept outside the repo). Store credit stays a separate balance
feature; nothing here touches it except the existing "Store credit cards" mover card on the list.

## What changed

- **List** (`/products/gift-cards`): header Add gift card product · Export · Create gift card;
  columns Code ending · Status · Customer · Recipient · Created · Current / Initial (Expiry date and
  Source hidden until the columns menu shows them); views All · Active · Used up · Disabled ·
  Expired; selection bar "Disable selected" then "Send selected". The row ⋯ menu is gone (Shopify
  has none). New Export dialog (current page / all / matching search; Excel CSV or plain CSV),
  built in the browser from the list API. Empty state: one card with Create gift card and Add gift
  card product. The gift card products card and the expiry settings card moved off this page.
- **Create gift card**: "Gift card details" card with a prefilled code, Initial value beside an
  expiry pill (popover: no expiry, 1/3/5 years, typed date + calendar), "Email the gift card now"
  + Preview email once a customer with an email is picked. Right column: Customer, Notes (pencil →
  dialog). Save bar from the start. Value presets and the recipient email/name/message fields are
  gone from this form (Shopify has none; the API still accepts them).
- **Gift card page**: title = code ending + status; Disable (confirm) · More actions (Adjust
  balance, Edit usage limit) · Send gift card. Masked code + pencil (Edit expiry dialog), a card with
  expiry / recipient / usage beside a gift tile, a Current | Initial balance card, then a Timeline
  of balance moves and the email. Right column: Created by, Customer (link one or remove it),
  Notes.
- **Create gift card product** is a page now (`/products/gift-cards/products/new`): Title, then
  currency + denominations list with bins and "Add denomination". Saves a draft and opens the
  product page for description, media, status and template.
- **Settings → Payments → Payment configuration** gets a "Gift card expiry" row with Shopify's
  dialog (never expire, or expire after N months/years; 12 to 120 months).
- `downloadCsv` takes `{ bom: false }` for a plain CSV.

## Not built (needs backend)

- Views Full and Partial (no balance-equals-initial filter in `giftCards.list`).
- Updated column (list rows carry no `updatedAt`).
- Timeline comments (no gift card comments store).
- Prev/next card arrows, "View activity" (no per-card audit feed).
- Description, media, status, collections, tags and theme template on the create product page
  (`giftCards.createProduct` takes only title + denominations).
