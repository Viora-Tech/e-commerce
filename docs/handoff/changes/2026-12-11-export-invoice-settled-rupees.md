# Export invoices use the rupees the gateway credited

Straight on `dev` (owner's rule). No migration (the snapshot is JSON; the new key is optional).

## Owner decision (11 Dec 2026)

A tax invoice for an order paid in another currency shows the rupee value the gateway credited
before its fee (`payment.settled_base_paise`, from #1866), not the book total from India prices,
and adds "Customer paid £122.99". The gateway fee is not deducted (separate expense, the
gateway's own GST invoice). Export under LUT stays 0% IGST. Example #2575: paid £122.99,
Razorpay base ₹14,446, book total ₹14,780 → invoice ₹14,446.

## What changed

- `packages/invoices/src/settled-base.ts` (pure): `foreignSettlement(payments, documentPaise,
  orderPaise)` gives what the customer paid (a parcel's share for a parcel invoice) and the
  rupees the document should come to = document total × (Σ settled base of foreign payments +
  rupee tenders such as gift cards) ÷ Σ book amounts. Null target while any foreign payment
  has no settled figure. `rebaseDocument(doc, target)` scales every line (goods and shipping)
  so they add up exactly to the target, remainder on the last line; tax scales with the line
  (0 under LUT); totals, rate/HSN summaries and amount in words follow. `customerPaidText`.
- Snapshot: optional `customerPaid { currency, amountMinor, settled }` (`snapshot.ts`).
  Credit notes set it to null.
- `packages/plugin-gst-invoices/src/issue.ts` `orderSnapshot`: for `tax_invoice` only, reads the
  order's captured/refunded payments (not `refund_needed`) and applies the above. Rupee orders
  are untouched.
- PDF (`templates/view.ts`): meta row "Customer paid" on tax invoices.
- Admin invoice page (`invoice-detail.tsx`): "Customer paid" fact and a line saying whether
  the rupee figures are the gateway's credited amount or still the order total. Copy
  `gstCustomerPaidContent` in `apps/admin/src/data/gst-invoices.ts` + Hindi.

## How invoices are stored, and #2575

An invoice row keeps a JSON `snapshot` (what the PDF prints), its totals columns and
`invoice_line` rows; the PDF is rendered from the snapshot and stored (`pdf_status`).

- A **queued draft** is rebuilt from the order when it is issued (`issueDrafts`, commit), so it
  takes the settled base if the fee sync has it by then.
- An **issued** invoice changes only through `regenerateDocument` (same number and date, PDF set
  back to pending), which refuses cancelled invoices and ones reported in a filed GSTR-1. It runs
  when staff save Export details on the invoice page, or use "Recalculate GST from products"
  (that one also refuses hand-edited invoices and re-reads products' GST on the order lines).
  Nothing rebuilds automatically when the fee sync records the base.
- So #2575's existing invoice (if already issued) keeps ₹14,780 until staff rebuild it, e.g.
  Save export details on its invoice page; then it shows ₹14,446 under the same number. If its
  month's GSTR-1 is marked filed, it cannot change (credit note / amendment route). If it is
  still queued, issuing it picks up ₹14,446.

## Follow-ups (not done)

- Auto-rebuild unfiled, unedited issued invoices when the fee sync records a settled base.
- A part refund on such an order is credited in book rupees against the rebased invoice (a full
  refund is capped at the invoice total, so it credits it exactly).
- Sales register "International" rows read the invoice totals, so they follow; the manual
  Currency / Rate fields on Export details are unchanged.

## Tests

- `packages/invoices/test/settled-base.test.ts` (ran, 5 pass): #2575 lines sum to ₹14,446 and
  print "Customer paid £122.99"; base missing keeps ₹14,780; rupee order unchanged; gift card
  beside the foreign payment; parcel share.
- `packages/plugin-gst-invoices/test/issue.test.ts` "an order paid in another currency"
  (database, not run here): issue before the base, rebuild after it under the same number;
  rupee order unchanged. Run with Docker: `cd packages/plugin-gst-invoices && bunx vitest run test/issue.test.ts`.
