# Cart drawer contents from the Rust server (off)

Why: opening the Cart & upsell drawer waits 400-900 ms on `cartUpsellDrawerAction`. Server actions
queue one at a time, and the read does a full cart read plus the automatic gift sync. A plain GET
served by Rust does not queue.

What changed (nothing visible yet):

- Rust: `GET /rs/actions/theme/cart-drawer` (apps/storefront-rs/src/actions/drawer/). It returns
  the same JSON as `cartUpsellDrawerAction`: `null` when the app is not live, else `DrawerData`.
  That covers version A/B, lines, rewards, upsells (picks, rules, collections, fill-buyable),
  add-ons, discounts and code, totals, the delivery date and the review stars. It is read-only
  apart from `getCart`'s re-price, which Next does too.
- Next: `GET /theme-actions/cart-drawer` (theme-actions route). It asks Rust while
  `STOREFRONT_RS_ACTIONS` names the new kind `drawer`; otherwise it calls
  `cartUpsellDrawerAction` itself, with `cache-control: private, no-store`. Nothing calls the
  route yet. The drawer UI (feat/instant-cart-drawer) can switch to `fetch('/theme-actions/cart-drawer')`.

Rust hands the request back to Next (`501`, `x-rs-fallback`) in these cases:

| Reason | When |
|---|---|
| `drawer:preview` | the preview cookie is set |
| `drawer:editor` | the theme editor's canvas is open |
| `drawer:gift-sync` | the automatic gift would add, remove or re-remember a gift (Next does the write) |
| `drawer:gift-cookie` | the `cu_gift` cookie is unclear |
| `drawer:delivery-pincode` | the shopper is signed in with a saved Indian PIN code (Next uses its courier cache) |
| `drawer:delivery-policy`, `drawer:delivery-calendar` | Rust cannot read the shipping settings or the calendar |
| `drawer:config` | the stored config has a shape Rust does not read |
| `drawer:preorder-date` | a pre-order override date Rust is unsure of |
| `discount segments` | a discount limited to customer segments |

Known differences:

- JSON key order differs. The values are the same.
- Rust checks the stored config less strictly than zod does.

Turning it on: add `drawer` to `STOREFRONT_RS_ACTIONS` on the storefront. That is a restart: ask
the owner first and do it in quiet hours.

Checks:

- `cargo test --bin storefront-rs drawer`: 8 tests pass.
- Parity test `apps/storefront-rs/tools/actions_parity/drawer.parity.test.ts`. It runs with
  `drawer.vitest.config.mts` on its own test database (`commerce_test_rsdrawer`); the command is
  in the file header. It compares the real `cartUpsellDrawerAction` with Rust over 31 steps.
  31 Dec result:
  `DRAWER PARITY {"steps":31,"answers":28,"fallbacks":3,"expectedFallbacks":3,"mismatches":0,"withUpsells":27,"withRewards":27,"withGap":14,"withDelivery":17,"withRating":21,"withDiscount":7,"versionB":3}`
