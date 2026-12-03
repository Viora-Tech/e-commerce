# Order page: app actions on imported orders

**Fixes #1831**

## What changed
The order page's **More actions** menu (`apps/admin/src/components/orders/order-actions.tsx`) now lists installed apps' actions on imported orders too, as the Orders list's row menu already did. On an imported order, items such as GST invoices' **Add to invoice queue** used to be missing from the order page while the list offered them.

The view-only rules for imported orders are unchanged: no shipping, hold, edit or payment moves until **Manage this order**. Each app action keeps its own conditions (`requires`, `whenState`).

## Check
Open an imported order. Its More actions menu shows the same Apps items as that order's "…" menu on the Orders list.
