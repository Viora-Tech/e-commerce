# Google: pre-orders are sent with their ship date

Merchant Center limited 439 pre-order items: "Missing attribute [availability_date]". We sent
`PREORDER` without a date.

- `ChannelItem.availableFrom` (`feedShipDay` in `sales-channels/catalog.ts`): the campaign's or
  product's ship date. "Ships in N days" is rounded up to a Monday, so the items are sent again
  once a week, not every day. No date, a past one, or one over a year ahead: nothing is sent.
- Google gets it as `availabilityDate`; the product page's structured data as `availabilityStarts`.
- A variant whose own "Allow pre-order" is off is now out of stock in the feeds, not a pre-order.

The shop must fill in the campaign's ship date: a date only in the note text cannot be sent.
