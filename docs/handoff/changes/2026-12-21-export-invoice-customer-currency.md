# Export invoices are made in the currency the customer paid in

Owner and their CA, 21 Dec 2026. For an export order placed from 22 Dec 2026 00:00 IST and paid in
another currency, the tax invoice prints prices, delivery, discount, tax, total and words in that
currency, and the total is exactly what was paid. One small line has the rupees:
"Total in rupees ₹14,445.41 (1 GBP = ₹117.4519)". The rate is the rupee total over the foreign total.

## How it works

- `DocumentSnapshot.inCurrency` (optional, no migration) holds the figures beside the rupee ones. Its
  `*Paise` keys are that currency's minor units. Every rupee field, column and `invoice_line` row is as
  before, so GSTR-1/3B, the sales register, customs and profit are untouched.
- `packages/invoices/src/customer-currency.ts` has the rules and the sums; `plugin-gst-invoices/src/customer-currency.ts`
  reads the order, payments and parcels. Templates read `view.doc` and format with `view.money`,
  `view.amount` and `view.cell`, never `formatRupees` for an invoice amount.
- Prices are the ones checkout showed. Rounding goes on delivery, else on a product line. An order edited
  since takes its rupee amounts at the rate it was paid at. Parcels split the total and add up to it.
- A document already issued in rupees stays in rupees through every rebuild (`staysInRupees`).
- Until the gateway reports its rupees the line says "Order value in rupees"; a rebuild updates it.

## Stays in rupees, on purpose

Delivery inside India; a gift card, store credit or second currency in the payment; not fully paid; a
currency missing from `@commerce/money` (KRW today); amounts that do not add up; IGST-paid goods of
several GST rates whose two taxes would disagree.

## Credit notes, vouchers, edits

- Full credit note: the invoice's currency. Part credit note: rupees, because a part refund's rupees are
  the order's own, not the gateway's, and would print a different rate.
- Pre-order receipt and refund vouchers, and delivery challans: rupees. The advance line on the final
  invoice is in the customer's currency.
- Edit invoice: amounts are typed in rupees and the foreign figures are worked out again at the
  invoice's own rate. A buyer or date change leaves them alone.

## Open

- Which rate the CA wants for the rupee value (rule 34) is still their question; nothing here changed it.
- With IGST paid, the small line gives the rupee total, not the IGST in rupees.
- The database tests in `packages/plugin-gst-invoices/test/issue.test.ts` were written but not run (no Docker).
