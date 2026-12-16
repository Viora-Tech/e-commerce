# Meta ad clicks: kept, shown on the order, and no false sales

Owner's rule: Meta brought the sale when someone clicked the ad and bought within 7 days. Ad views
never count.

- **The click is kept.** A shopper who lands from an ad and says yes to cookies on a later page is
  recorded from the ad's landing page, not "Direct". The beacon gets the landing kept in the browser
  (`wc_ad_click`) only after a yes to analytics and marketing. A no deletes it, from the cookie and
  open carts too. `fbclid` now counts as a campaign signal in an open session.
- **Order page.** The Conversion card has a "Meta ad click" row: campaign, ad, time. It sits in
  `attribution.adClick` beside the last visit's source, which is unchanged. No migration. Only a
  link with the ad's paid tags counts; a bare `fbclid` does not (Facebook adds it to unpaid links).
- **Instagram to Chrome.** An order without its own click looks for one on another cart of the same
  store with the same email or phone in the last 7 days, and says "matched by email or phone". One
  query on the existing `cart_store_status_updated` index.
- **No false sales.** No Purchase goes to Meta, from the server or the thank-you page, for an order
  marked as a replacement, paid in full with store credit, or placed with a staff email. The Event
  log says why. The `skip_reason` check in the database lists seven reasons, so these three are kept
  in the row's `error` column and read back as reasons (`withSkipReason`); a later migration could
  widen the check.
- **Event log.** The Matched column wraps instead of running over Value and Order.

Where `fbc` can still be lost: the "share this order" tick while the banner is unanswered (the click
is only in the browser's storage), and the same items checked out again from a second browser, which
reuses the open draft and writes its own browser details over the first one's.
