# api-rs: writes, apps group 3 (25 Dec 2026)

Branch `rust-move`. `apps/api-rs/src/procs/kit_writes_apps3.rs` ports the Cart drawer's
whole-config writes, `cartUpsell.saveDraft`, `duplicateCart`, `createTest` and `activateCart`,
plus `affiliates.programs.archive` for a program nobody is in.

- Drawer configs parse with `zod/cart_drawer_config`: core's `CartDrawerConfigSchema` minus its
  two refines, which Rust checks after the parse, then `normaliseSections`.
- Still on TS: a draft with Custom HTML (`sanitize-html`), an Activate that writes discounts,
  archiving a program with affiliates (coupon re-sync), and refusals.
- Parity: section `apps3` in `tools/parity_writes.ts`. Together with `apps2` and `apps`:
  152/152 match.
