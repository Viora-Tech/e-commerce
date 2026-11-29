# Customer page laid out like Shopify's (owner-approved, no Figma)

Pushed straight to `dev`. No migration. Code: `apps/admin/src/components/customers/`.

## What changed

- **Strip under the header** (`customer-summary-strip.tsx`): Amount spent · Orders · Customer
  since · Group, one line, no notes under the figures. Group comes from
  `customer-group.ts` (`customerGroup`, tested in `customer-group.test.ts`): no order in the
  active window (90 days) is At risk; otherwise 3+ orders Loyal, 2 Returning, 0 or 1 New.
- **Last order placed** (`last-order-card.tsx`, replaces `customer-orders-card.tsx`): the
  newest order with its number (link), order/payment/fulfilment chips, date and time, up to 5
  lines with pictures, titles and quantities (read with `orders.linePeek`), and the total.
  Footer: "View all orders (N)" (the orders list searched by the customer's email, else
  phone; there is no customer-id filter on the list yet) and "Create order" (the draft order
  page with this customer). No orders: an empty state with Create order.
- **Timeline** (`customer-timeline-card.tsx`, replaces `customer-activity-card.tsx` and
  `messages-card.tsx`): a staff comment box at the top like the order page, then orders,
  messages (sent, failed, skipped, queued), comments and notes, cancellations, returns and
  refunds, grouped by day. Comments are stored in the existing `customer_note` table through
  the new `customers.addNote` route (`packages/api/src/routers/customer-notes.ts`), with the
  author shown under each one (`getCustomer` now returns `notes[].author`).
- **Customer card** (`customer-card.tsx`): one card with three parts:
  `customer-contact-section.tsx` (was `profile-card.tsx`), `customer-address-section.tsx`
  (was `customer-addresses-card.tsx`: the default address, then "N more addresses" / "Manage
  addresses" opens billing and the other saved addresses with every action they had) and
  `customer-marketing-section.tsx` (was `marketing-consent-card.tsx`; same switches, history
  and privacy tools). The phone prompt shows once, in the contact part.
- **Store credit and Gift cards** moved to the right column as small cards. Store credit keeps
  Add/Remove and its dialog; history sits behind "Show history". Gift cards now always shows,
  with the active balance, an Issue button (gift card page, needs Products write) and the list.
- Business details, Notes, Tags, Metafields, the Next step banner and the Loyalty app card are
  unchanged and where they were.

Copy: `apps/admin/src/data/customer-page.ts` with the Hindi twin `data/hi/customer-page.ts`.

## Left for later

- The Issue gift card page does not pick up the customer yet; the merchant picks them there.
- An orders-list filter by customer id would make "View all orders" exact for customers with
  no email or phone.
