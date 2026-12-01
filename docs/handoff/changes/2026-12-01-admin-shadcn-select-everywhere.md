# Admin: the shadcn popover Select everywhere, no browser dropdowns

Owner, 1 Dec 2026: the browser's own dropdown (for example the Rollouts "Launch" kind picker)
must never appear in the admin.

Every `NativeSelect` and raw `<select>` in `apps/admin/src` (44 files, 56 pickers: analytics
query and reports, Cart upsell editor, Chatwoot, GST invoices, Loyalty, Pixels, manual parcels,
catalogs, the three bulk-edit grid cell editors, Inbox, the date range picker, Markets, Media,
notification design, Payments, Pre-orders, Products, Rollouts, box presets, Checkout settings and
the table date filter) now uses `Select` from `@commerce/ui/shadcn/select`, the same pattern as
the ~98 files that already did: `id`, `aria-label`, `size` and `className` on `SelectTrigger`,
`<SelectValue />` showing the option's label, values and change handling as before.

- An option whose value was `''` (None, No sort, Any, Everyone, Automatic, No reward, No campaign)
  now travels under a stand-in (`'__none__'`, `'__automatic__'`), because the Select keeps `null`
  for "nothing chosen"; the handler turns it back into `''` / `null` exactly as before.
- Placeholder-only options ("Pick a product", "Pick a gift") became `SelectValue placeholder`.
- Bulk-edit cell editors (products, orders, customers): the list opens at once (`defaultOpen`),
  picking commits the cell, Escape or a click outside closes the editor without a change. Key
  presses inside the list do not reach the grid.

Guard: new sweep `scripts/sweeps/admin-native-select.test.ts` (docs/guardrails.md, section ae)
fails on a `native-select` import or `<select` in any `apps/admin/src/**/*.tsx`. NativeSelect stays
in packages/ui because the storefront affiliate portal still uses it. The GrapesJS merge-tag
dropdown in `growth/campaigns/visual-builder/grapes-config.ts` is HTML for the third-party
builder's toolbar and is left alone.
