# api-rs: writes group I, settings (25 Dec, branch rust-move)

- 17 more admin writes run in Rust, off in production like the rest of api-rs, all in
  `apps/api-rs/src/procs/kit_writes_i.rs`:
  - `checkoutSettings.save` (checkout preferences and the COD fee; no payment keys),
  - `markets.create`, `markets.update`, `markets.setEnabled` (no domain or DNS calls),
  - `shipping.profiles.create`, `update`, `moveToGeneral`,
  - `loyalty.rules.save`, `loyalty.campaigns.save`,
  - the seven `deliveryOptions.*` writes (`saveOption`, `saveRule`, `reorderOptions`,
    `reorderRules`, `saveRouteSetting`, `saveProtect`, `saveOptions`),
  - `taxes.save` (GSTIN, rate, the two switches, the GST invoices app's seller block and domestic
    series, and the series' next number).
- Shared: `kit_writes_h::add_registration` (the body of `businessGst.addRegistration`) and
  `adopt_store_gstin` (TS `adoptStoreGstin`); invoice numbering helpers in `kit_writes_i.rs`
  (financial year, `formatSeriesNumber` with `{FY}`/`{GST}`, the 16-character check, the
  next-number floor).
- Still on TS: `customerAccounts.save` (sign-in availability needs decrypted app credentials),
  markets with an own domain or an abroad courier, unknown currencies or languages, and every
  Zod refusal TS words itself. Full list: `apps/api-rs/docs/plan.md`, "Writes, group I".
- New constants `consts/markets_consts.json` (countries, names, currencies, languages).
- Sweep `tools/parity_writes.ts`: new section `settings7`. Full sweep 585/585, answers 468/468,
  DB diff 585/585.
