# Export invoices are made in the currency the customer paid in

Owner and their CA, 21 Dec 2026. For an export order placed from 22 Dec 2026 00:00 IST and paid in
another currency, the tax invoice prints prices, delivery, discount, tax, total and words in that
currency, and the total is exactly what was paid. One small line has the rupees:
"Total in rupees ₹14,445.41 (1 GBP = ₹117.4519)". The rate is the rupee total over the foreign total.

## How it works

- `DocumentSnapshot.inCurrency` (optional, no migration) holds the figures beside the rupee ones. Its
  `*Paise` keys are that currency's minor units. Every rupee field, column and `invoice_line` row is as
  before, so GSTR-1/3B, the sales register and profit are untouched.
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
- An IGST-paid export with goods of several GST rates can fall back to a rupee invoice; booked before that
  invoice is issued, customs still gets the value at the foreign prices.

## Customs says what this invoice says (owner, 21 Dec 2026)

- ShipGlobal, DHL Express and FedEx get the invoice's foreign product price at the invoice's own rate:
  £94.87 of £122.99 that came in as ₹14,445.41 is ₹11,142.66, not the ₹11,499 India price. Delivery is still
  left out. Orders whose invoice is in rupees declare what they did before.
- One set of sums, `packages/core/src/order/customer-currency.ts`, used by the invoice, by a booking made
  before the invoice is issued, and by one made after. Moved there from `packages/invoices`.
- Booked before the gateway reports its rupees, the value uses the order's own rupees, so an invoice issued
  later can differ by the exchange rate.
