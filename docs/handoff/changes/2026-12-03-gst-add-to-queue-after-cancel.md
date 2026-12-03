# GST invoices: Add to queue after a cancelled invoice

**Fixes #1830**

## What changed
The order card in the GST invoices app (`apps/admin/src/components/apps/gst-invoices/order-card.tsx`) now shows **Add to queue** whenever the order has no live tax invoice.

Before, it hid the link as soon as any non-draft document existed. That covered a cancelled tax invoice, a packing slip and an order confirmation. So after a merchant cancelled an invoice (for example one recorded with the wrong number), there was no way to queue the order again from its page. The server already ignored cancelled invoices.

## Check
1. Open an order whose tax invoice is cancelled. The GST invoices card shows "No invoice yet · Add to queue".
2. Click **Add to queue**. The order appears in the Queue.
