# Merchant guide: replacing a faulty item

**15 December 2026, on `dev`.** Docs only.

`apps/docs/content/merchant-guide/orders/returns-and-rto.mdx` has a new section, **Replace a
faulty item**: start from the old order's return, use Exchange for the same product and Store
credit for a different one, never **Add credit** on the customer's page (it makes no credit note),
the credit note deadline, imported orders, and how to add up the profit by hand.

Checked against `returns/resolve.ts`, `returns/service.ts` (imported orders refuse a return),
`plugin-gst-invoices/src/credit-notes.ts` and `queue.ts` (a ₹0 order is still queued).
