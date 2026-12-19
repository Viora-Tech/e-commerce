# Snapmint says "You're not eligible" at checkout (19 Dec 2026)

Owner: do not hide Snapmint, say the shopper is not eligible.

- A "no" from Snapmint's visibility check, or an order outside ₹199 to ₹1,00,000, keeps the row on
  the list, greyed, with the reason (`data/checkout-lender.ts`, `lib/lender-block.ts`). It cannot be
  picked; a pick moves to the next way to pay.
- No answer (timeout, error, server IP not allow-listed) still lets the shopper try, and is now
  logged: `lender visibility check gave no answer`. `SnapmintProvider.checkAvailability` throws in
  that case; `lenderVisibleAction` catches it.
- Still hidden without a 10-digit Indian mobile on an Indian address.

The message needs Snapmint to allow-list the live server's IP for the visibility API. Not seen
against the live API. No migration.
