# Cart drawer & upsells app, phase 1 (new built-in app)

Branch `feat/cart-upsell-app` (from `origin/dev` d9740dd2b). Migration `0276_cart_drawer`
(`when` 1796300000000, after `feat/social-posting-app`'s unmerged 0274/0275; renumber at merge
if needed, see `koomerce-release-flow`). Plan: owner-approved "best of both" Essential + Upcart
list (29 Nov); phase 1 = features 2, 3, 4, 5, 6, 7, 10, 14.

## What changed

- **New app `cart-upsell`** ("Cart drawer & upsells", built-in, free: not in `APP_PRICING`).
  Manifest `packages/core/src/cart-upsell/app.ts`, registered in `commerce.config.ts`; catalogue
  regenerated. Engine in `packages/core/src/cart-upsell/` (`schemas.ts` config, `presets.ts` looks
  and reward templates, `rewards.ts` tier math, `drawer-data.ts` drawer data + preview,
  `service.ts` draft/publish/unpublish, `view.ts` storefront read). Browser-safe subpath
  `@commerce/core/cart-upsell`.
- **Rewards own real discounts** (no Upcart-style display-only bar). Publish writes one automatic
  discount per tier (`tierDiscountInput`) and one for the upsell discount
  (`upsellDiscountInput`), marked `discount.managed_by = 'cart-upsell'`; removed tiers are
  disabled, never deleted. Unpublish (and uninstall, `apps.service.ts`) disables them. The bar
  measures goals with the evaluator's own `goalMeasure`, and "applied" comes from the resolved
  discount's parts, so the drawer, cart page and checkout cannot disagree.
- **Discount engine**: new type `gift` (`discounts/gift.ts`: one gift unit free per order, the
  goal measured without that unit), bxgy "buys" may be `all` (any item; only the app writes it),
  `goalMeasure` in `evaluate.ts`. Managed discounts: API refuses update/toggle/delete
  (`DiscountManaged`, PRECONDITION_FAILED); the discount page shows a note linking to the editor;
  duplicating one makes a merchant-owned copy.
- **Table `cart_drawer`** (draft + live config, store RLS, `storefront_cache_notify` trigger,
  added to `STOREFRONT_CACHE_TABLES`); column `discount.managed_by`.
- **Storefront**: `components/cart/cart-upsell-drawer.tsx` + `lib/cart-upsell-actions.ts`
  (drawer read, variant swap in one transaction). Mounted in `app/-s/[storeId]/layout.tsx` in both
  paths while published: replaces our themes' `CartDrawer` (and its free-shipping bar); in
  imported Liquid themes the shim (`cartDrawer` flag) opens our drawer after `/cart/add` instead of
  going to /cart, header `/cart` links open it, and Dawn-style theme drawers/notifications/free
  shipping bars are hidden (feature 14).
- **Shared drawer UI** `@commerce/blocks/cart-upsell` (frame, view, rewards bar with labelled
  milestones, line with inline variant select + compare-at + "Save ₹X", upsells carousel/list,
  folded discount code with chip, "You save", totals, trust line, payment icons, checkout). The
  admin preview renders the same component.
- **Admin** `/apps/cart-upsell`: Home (status, setup guide, Publish/Unpublish, the discounts
  publish turns on, theme note), `/setup` wizard (5 looks, then module cards, preview docked),
  `/editor` (section tree with On/Off + drag per group, Settings/Design tabs, live preview
  desktop/phone and with items/empty, Save draft, Publish). Copy `data/cart-upsell.ts` + Hindi.
- API `cartUpsell.*` (`state`, `previewProducts`, `saveDraft`, `publish`, `unpublish`);
  `cartUpsell.publish` is a sensitive MCP path.

## Tests

- Added `packages/core/src/discounts/gift.test.ts` and
  `packages/core/src/cart-upsell/rewards.test.ts` (tier → discount mapping, bar progress,
  "reached" agrees with the evaluator over many carts, preview pricing with Combinations,
  sections, upsell choice). Run here with the test database.
- Typecheck run for db-dependent packages touched: core, blocks, api, storefront, admin.

## Left to do / for the owner to check

- Localhost: install the app, run the wizard, edit, Publish; check the drawer on a Zero Drift
  (our) theme and on the imported Waimers theme (add to cart opens our drawer, theme drawer hidden,
  no theme free-shipping message). Check a tier's discount at checkout matches the bar.
- Not done (deviations): overlay **blur** is left out (docs/conventions "Smooth UI" bans backdrop
  blur on fixed overlays); "only the highest tier" stacking (needs an upper bound on a discount);
  express checkout buttons; review stars and side-cart upsells; real-product picker and language
  switcher in the preview; upsell prices ignore market catalog fixed prices. Phase 2/3 per plan.
- `db:migrate` not run. A gift tier must have its product and option before Publish.
