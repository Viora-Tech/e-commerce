# Returns admin: what customers can ask for, request switches, refund fee

Committed straight to `dev`. Admin side of `2026-12-22-returns-rules.md` (server commit
6dccf4020), from the approved Figma frame "Admin · Settings › Returns (new)" (node 1423:163).

## What changed

- **Return requests** (Settings → Returns → Return requests panel): four switches under "Let
  customers ask for returns online": Review every request, One request per order, Unboxing video
  for damaged or wrong items, Show "Return or claim" in emails and the footer (`reviewEvery`,
  `onePerOrder`, `unboxingVideo`, `showLink`). Saved by the Save bar.
- **What customers can ask for** card on the Returns page (`ask-rules-card.tsx`): first row "All
  other products" (the shop's defaults: online returns on, exchanges on, usual warranty), then
  every rule with Refund / Exchange / Warranty chips and Edit.
  - Rule dialog (`ask-rule-dialog.tsx` + `ask-rule-fields.tsx`, was `warranty-length-dialog.tsx`):
    Brand / Collection / Product (the discount Browse picker for products and collections),
    Refund allowed, Exchange allowed, warranty length (0 = no warranty), Ask for a serial number,
    Remove. It always sends `refundAllowed` and `exchangeAllowed`, so editing never resets them.
    Rules save straight away.
  - The "All other products" Edit (`ask-defaults-dialog.tsx`) changes the page form only (Save bar):
    Refund ↔ "Let customers ask for returns online", Exchange ↔ the Exchanges switch, warranty
    length ↔ the usual warranty (0 turns claims off and keeps the saved length).
  - Chips follow the shop: exchanges off shows "Not allowed" everywhere; claims off shows "No
    warranty".
- **Refund fee** card (`refund-fee-card.tsx`): COD rupees and prepaid percent (whole numbers).
- **Return page**: the Settle card's amount hint adds "Refund fee −₹49 already taken off." when
  `refundFeePaise > 0` (not on RTO).
- **Old warranty page** `/settings/returns/warranty` now redirects to `/settings/returns`; the
  "Warranty length by product or brand" link row left the Warranty claims card.
  `warranty-length-page.tsx`, `warrantyLengthContent` (and its Hindi) and
  `routes.settings.warrantyLength` are removed.

Copy: `returnRequestSwitchesContent`, `askRulesContent`, `refundFeeContent` in
`apps/admin/src/data/returns.ts`, Hindi in `data/hi/returns.ts`.

## Checks

- Admin typecheck (TypeScript 7), biome on the changed files, `lint:shadcn`, `lint:components`
  (only the existing soft-cap warning on `returns-settings.tsx`, 312 lines): clean.
- Sweeps no-orphans, design-guard, ui-polish, dead-code, admin-routes: the failures listed are all
  in other files (older ones), none in these.
- Not tried in a browser; the owner tests by hand.

## Notes

- A prepaid percent with decimals saved by the API shows rounded and saves rounded once touched.
- Rule rows show the kind ("Collection"), not a product count (the list API has no count).
