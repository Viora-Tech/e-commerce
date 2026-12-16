# Fixes from the release checks (16 Dec)

- **Theme versions:** a restored version, or a draft, whose home page is only a Hero was ignored by
  the editor (`loadTemplate`). The "one lone main section is still the default" rule now applies
  only to pages with a Blocks version of their own.
- `courierLookupFetch` type checks in the worker; no change when it runs.
- `order_replacement` and `variant_component` are listed as exempt from the storefront cache triggers.
- Tests brought up to date: Snapmint's 6 months on tiles, the ₹7 message charge in the profit
  reports, the Delhivery connection test (its lookups no longer use the global `fetch`), and the
  table seeder fills two keys that must differ.

Still failing, from before: `section-settings-coverage.test.tsx`, one case in `app-blocks.test.ts`,
`blocks-theme-defaults.test.ts`, the product page in `admin-page-statements.test.ts` (19 statements,
limit 17), and two type errors in `market-currency-payment.test.ts`.
