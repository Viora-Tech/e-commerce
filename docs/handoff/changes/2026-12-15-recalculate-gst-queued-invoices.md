# Recalculate GST on queued invoices (15 Dec 2026)

Order lines keep the GST rate they were placed with, and issuing a queued draft reads those lines.
So an order placed while its product's Charge GST was off was issued at ₹0 GST, whatever the
product said later. The refusal message ("takes the products as they are when it is issued") was
wrong.

Now `refreshInvoiceGst` (`packages/plugin-gst-invoices/src/refresh-gst.ts`) takes a queued draft as
well as an issued invoice:

- the order's lines take the products' GST rate and HSN, and the draft is rebuilt. It stays in the
  queue with no number, and no PDF is drawn until it is issued;
- other queued parcels of the same order are rebuilt too, as they bill the same lines;
- the total never changes (prices include GST): ₹10,680 at 18% reads ₹9,050.85 + ₹1,629.15;
- cancelled invoices and ones reported in GSTR-1 are still refused.

Where: GST invoices → Queue → a row's new ⋯ menu → Recalculate GST, and the "GST from products"
card on an invoice's page when that invoice is a draft. The copy has a Hindi overlay now
(`data/hi/gst-invoice-refresh.ts`).

No migration. The order's own saved tax (`order.tax_paise`, `order.tax_breakdown`) is not
rewritten, as before for issued invoices: the order page's GST line and tax analytics keep the figure
from checkout, while the invoice and GSTR-1 use the corrected one.

Tests: `packages/plugin-gst-invoices/test/refresh-gst.test.ts` (discounted order saved at 0%, figures
stored on the parcel, Charge GST off then on), `parcels.test.ts` (two queued parcels).
