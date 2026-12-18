# Damaged returns ask before going back in stock

Branch `dev`. No migration, admin only.

On a finished return or warranty claim, "Put back in stock" now opens the shared
`ConfirmDialog` ("This item was marked damaged" / "Put it back in stock anyway? It can then be
sold again.") when the arrival condition was Damaged or the warranty test result was Fault found
or Damage not covered. Good or Used items still restock on one click.

- Code: `apps/admin/src/components/returns/restock-button.tsx` (used by the Result card, the
  exchange swap card and the resolve card).
- Copy: `returnDetailContent.restock.damagedTitle` / `damagedBody` in
  `apps/admin/src/data/returns.ts` (no Hindi overlay for this block yet).
