# Account orders: Active / Completed tabs, one-button cards, step bar (23 Dec 2026)

Figma "Account orders · restyle · 22 Dec" (1435:15168), owner's 22 Dec answers.

- My Orders (`/account`): tabs Active / Completed with counts, kept in `?tab=completed` (server
  rendered). Active = not delivered or an open return/exchange/warranty request; Completed =
  delivered with nothing open, cancelled, or returned. Rules in `apps/storefront/src/lib/order-card-state.ts`.
- Each card: first product's picture and name, "and N more items", state chip, one button (Track
  order, View order, Get help, Leave review, Buy again). Leave review shows on delivered orders while
  the Reviews app is on and the shopper has not reviewed every product; it opens the order page's items.
- Order page: Packed / Shipped / Out for delivery / Delivered bar on top of the tracking card
  (`lib/order-steps.ts` has the shipment-state map). Cancelled shows a red "Order cancelled" line,
  a parcel coming back an orange "Coming back to us" line.
- Core: `ShopperOrderSummary` gains `firstTitle`, `productCount`, `openRequest`.
