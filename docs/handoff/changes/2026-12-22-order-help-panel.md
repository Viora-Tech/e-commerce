# Order page actions column (22 Dec 2026)

The shopper's order page (`/account/orders/[number]`) gets Fuaark's actions column: a "Need help
with this order?" card with one block per option the shop has turned on. Each block has a line
icon, a bold title, an Available (green tint) or Unavailable (grey) badge, a one-line reason and a
full-width button: dark and linking to the existing request page when available, greyed out and
disabled when not.

- **Return**: shown when online returns are on (Settings > Returns). Reasons: "Request a return
  until 3 Jan 2027.", "Return window ended on 3 Jan 2027.", "Not delivered yet.", "This order was
  cancelled.", "Every item is already in a request."
- **Exchange**: shown when exchanges are on. Same reasons, plus "No other size or colour to swap
  to right now." and, for imported orders, "Exchanges are not available for this order."
- **Warranty claim**: shown when warranty claims are on. "Covered until 23 Dec 2027. Claim if it
  stops working.", "Not delivered yet.", "These items have no warranty.", "Warranty ended on ...",
  "Every item is already in a request.", "This order was cancelled."
- **Cancel order / Change delivery address**: not shown. The shop has no shopper cancel or
  address-edit feature; a block that could never be Available would only mislead.

Layout: from `lg` the card sits at the top of the right column (summary, address, documents under
it); on a phone it comes first, above tracking and items. A shop with all three off sees the page
as before (returns card with its own window line).

The rules live in `apps/storefront/src/lib/order-help.ts` (`orderHelpBlocks`, pure, tested in
`order-help.test.ts`) and reuse `orderReturnState`, `exchangeState` and `warrantyState`.
`order-aftercare.ts` now passes the exchange window's reason and each item's cover. The old
"Something not right?" card (`aftercare-card.tsx`) is removed; the returns card stays for the list
of returns so far and the "request sent" note. Copy: `data/aftercare.ts` `help` (no Hindi overlay
for account pages).
