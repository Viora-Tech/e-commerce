# Cart drawer & upsells app, phases 1 to 3 (new built-in app)

Branch `feat/cart-upsell-app` (from `origin/dev` d9740dd2b). Migration `0277_cart_drawer`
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

## Phase 2 and 3 (same branch, 29 Nov)

Migration `0278_cart_upsell_offers` (`when` 1796380000000): `discount.goal_below`,
`cart_drawer.traffic_percent`, table `cart_upsell_event` (store RLS, unique per order and variant
for post-purchase adds). Additive only.

- **Phase 1 leftovers**: star ratings on upsell cards (Reviews app's published reviews, switch
  in Upsells); upsells beside the drawer on wide screens (`placement: side`, `CartDrawerSide`);
  "only the highest tier" stacking (`rewards.stacking`): each tier's discount gets
  `goal_below` = the next tier's goal, the evaluator rejects it past that (`next_tier`), and the
  bar shows the lower tier as reached, not "another offer gives more". Express checkout buttons
  in the drawer: **skipped**, our Express card is UPI that needs the address and a shipping
  option first, so a cart button could not pay in one tap; checkout already shows it on top.
- **Feature 1, product page offers** (`offer-schemas.ts`, `offers.ts`, `product-offers.ts`):
  quantity breaks (radio bars, Most popular badge, option select) become one automatic
  products discount per bar, bounded by the next bar (exactly the bar reached applies); a
  frequently-bought-together bundle becomes a combo deal (only with every item in the cart).
  Prices on the page come from the checkout evaluator. Shown under Add to cart by themselves
  (`autoPlace`): our themes in the buy box (`belowBuy`), imported Liquid themes after the
  theme's `/cart/add` form or in a bundle app's block slot (Kaching, Bundler, FBT…,
  `app-block-slots.ts` `product-offers`). App block `cart-upsell/ProductOffers` for placing it
  in the theme editor (`commerce.blocks.config.ts`). Adds go through `addOfferAction`, which
  re-reads the offer and only adds its own products, then the drawer opens.
- **Feature 1, post-purchase** (`post-purchase.ts`): order page card, one tap adds one unit at
  the offer price. Under the order's `FOR UPDATE` lock it re-checks: cash on delivery, unpaid,
  open, nothing packed, within the window, the store's COD limit; records the add once per order
  and item (repeat or parallel taps add once), then `editOrder` adds the line (stock held,
  totals and GST again, COD amount moved, timeline note, `order.edited` tells the shopper).
  **Prepaid orders skipped** (they would need a second gateway payment; next phase).
- **Feature 9, add-ons**: section `addons`, up to 3 (shipping protection, gift wrap, any
  product), never pre-ticked; ticking adds the product's variant at its own price.
- **Feature 8, timer**: section `timer`, per browser session (sessionStorage), never restarts
  in the session, hides or shows the merchant's end text at zero; the editor says it holds no
  stock or price.
- **Feature 11, A/B**: Version B is a second `cart_drawer` row (Home, A/B test card: start,
  edit `?version=b`, publish, traffic 1 to 99%, end or keep B). Visitors with an analytics yes
  are drawn with the rollouts' hash (`drawerArm`); others see A. **B uses A's rewards, upsell
  discount, product offers and post-purchase offer** (`versionBLive`), because those discounts
  are automatic and store-wide: checkout charges both versions the same.
- **Feature 12, analytics** (`/apps/cart-upsell/analytics`): drawer opens, upsell views, adds,
  orders with an add, added revenue (an add matched to its cart's order, cancelled and test
  orders left out; post-purchase on its order), vs the previous period, by source, by version,
  by day, CSV export.
- **Feature 13, preview link** (Home): signed token (HMAC, 24 hours) to
  `/cart-preview?t=`, which sets `wc_cart_preview` (the `wc_` prefix keeps the page out of the
  CDN); that browser sees the saved draft drawer, opened once by itself; nothing recorded.
- New admin page **Offers** (quantity breaks, bundles, post-purchase), copy in
  `data/cart-upsell-extras.ts` + Hindi.

Tests: `cart-upsell/offers.test.ts` (offer math vs the evaluator, highest tier, A/B draw and
Version B money), `post-purchase.test.ts` (database: add, COD amount, once under parallel taps,
refusals), `versions.test.ts` (database: publish writes the combo and bounded break discounts,
Version B, preview token per store). Run with the test database; typecheck core, blocks, api,
storefront, admin; admin i18n test; storefront routing test.

## Left to do / for the owner to check

- Localhost: install the app, run the wizard, edit, Publish; check the drawer on a Zero Drift
  (our) theme and on the imported Waimers theme (add to cart opens our drawer, theme drawer hidden,
  no theme free-shipping message). Check a tier's discount at checkout matches the bar.
- Phase 2/3 on localhost (after `db:migrate` to 0278): Offers page, add quantity breaks and a
  bundle, Publish, open a product page on a Zero Drift theme and on the imported Waimers theme
  (offers under Add to cart; prices equal the cart and checkout). Place a COD order and add the
  post-purchase item from the order page (order total, COD amount, email). Tick an add-on and
  run the timer in the drawer. Start an A/B test, publish B, open the store in two browsers
  with analytics allowed. Make a preview link with an unpublished change. Analytics page.
- Not done (deviations): overlay **blur** (Smooth UI rule); express checkout buttons (see
  above); post-purchase on prepaid orders; Version B's own rewards (would need checkout to know
  the visitor's version); a product page pop-up offer; real-product picker and language switcher
  in the preview; upsell and offer prices ignore market catalog fixed prices; a quantity break,
  a bundle, a gift tier and the upsell discount are all "product" discounts, so only the biggest
  of them applies to one cart (the engine's one-per-class rule).
- `db:migrate` not run. A gift tier, an add-on and a bundle need their product before Publish.

## Fix: app detail page layout (every app)

- Root cause: `DataCard` is `h-full` and the listing grid stretched its rows, so "What it does"
  grew to the right column's height, and the stacked cards on the right were each forced to the
  column height then shrunk; `Card` is `overflow-hidden`, so the access list was cut off. The
  access rows were a 3-column grid that squeezed the reason into a narrow middle column.
- Now: grid `items-start`, cards `h-auto`; "What it does" shows the description plus the
  manifest's `highlights`, then a "Works with" card (catalogue `worksWith`, read on the server
  page); access rows are name + level chip on one line, the reason below at full width (also in
  the install step and permissions sheet). Checked Chatwoot and Shopify importer (8 scopes) on
  localhost.

## Owner feedback 29 Nov: layouts not colours, Upcart's drawer, editor redo, no floating "…"

- **Layouts, not colours.** The wizard's first step and the editor's Design row pick one of five
  layouts (`DRAWER_LAYOUTS`, `applyLayout` in `presets.ts`): Classic, Compact, Upsell first, Side
  panel, Minimal, each a wireframe card (`layout-card.tsx`). The colour presets and pickers are
  gone (`color-field.tsx`, `preset-swatch.tsx` deleted). `design` keeps only the page dimming;
  colours a drawer saved before are dropped on read (zod strips them), so the theme wins.
- **Theme colours.** The drawer reads our themes' CSS variables on the page (`--color-bg`,
  `--color-ink`, `--btn-bg`, `--radius-button`...). On an imported Liquid theme,
  `cartDrawerTheme` reads the theme's first colour scheme (scheme group roles, then Dawn/Horizon
  setting names) and the storefront passes it (`requestCartDrawer().theme`); the font is the
  page's. The admin preview gets the same through `cartUpsell.themeLook`.
- **Upcart's storefront look** (side by side with `capture/upcart`): header "Cart • n", rewards
  line with the amount in bold and labelled milestone icons on the bar, bigger line pictures with
  a bin and a square stepper, "(Save ₹X)", filled upsell cards with side chevrons and a
  full-width Add, the code field always open, discounts as tag chips, "Checkout • ₹total". The
  variant selects are styled (`cart-drawer-select.tsx`), no browser look.
- **Editor redo.** Fills the window (`data-page-fill`), each column scrolls itself: 15 rem tree
  (Design first, grouped, grip on hover, a small switch per section), 24 rem settings column with
  a Shown/Hidden chip, help text behind an (i) tooltip, tiers as compact cards (title, chip and a
  bin icon on one row, goal and reward side by side); the preview takes the rest, over a sketch
  of a store page in the theme's colours (desktop) or in a phone frame.
- **No floating "…" on app pages** (all apps, `app-shell.tsx`): Settings is in each app's sidebar
  rows, Uninstall on the Installed apps list. The status pill and an app's header action still
  float when an app has them.
- Comparison notes and screenshots: scratchpad `december/capture/ours-vs-upcart.md`. Still
  different: the preview link hides reward tiers until Publish writes their discounts; our footer
  shows more rows by default; no per-line discount chip.

### Closer to Upcart's drawer (29 Nov, later)

- **Rewards bar on the preview link before Publish.** `cartUpsellView(..., draft)` draws the
  draft's bar from its own tiers (`configTierRules`), reached counting as applied; display only,
  so prices and checkout stay as they are until Publish writes the discounts. Bar 0.375 rem, round
  milestone icons on it, 0.625 rem labels under them (a milestone near the start keeps its label
  inside the bar).
- **Footer trimmed:** code field + Apply on one row, then "Discounts [chip] - ₹X" rows (now part
  of Checkout) and "Checkout • ₹total". You save, Totals (subtotal + note) and Trust line are
  optional sections, off in a new drawer; Totals is no longer always on. The Loyalty app's points
  box is kept out of the drawer (`data-kl-skip` on `.cu-drawer`); it still shows on the cart page.
- **Upsells compact:** small "You may also like" heading with small arrows on its right, one slim
  card per row (3.5 rem picture, title, prices, option select, small Add on the right).
- **Tighter rhythm:** 1 rem side padding, header "Cart • n" small bold, 4 rem line pictures,
  default width 24 rem, timer as a tinted "Your items are reserved for {time}" line under the
  header, empty cart message centred.

### App home in Upcart's layout (29 Nov, later)

- **Header:** "Cart drawer" with Live on your store / Live, changes not published / Not live,
  then the date range picker (Last 30 days), Publish or Unpublish (outline) and Open editor.
- **Earnings:** three stat tiles (Upsell revenue = added revenue minus add-ons, Add-ons revenue,
  Orders with cart offers), each against the period before with a trend line. `CartUpsellPeriod.days`
  gained `addonRevenuePaise` and `orders` for the lines.
- **Analytics fix:** the analytics queries passed `Date` objects into raw `sql`, which the
  postgres driver rejects, so the Analytics page and the home's Earnings never loaded. They now
  pass ISO strings cast to `timestamptz`.
- **Not live yet:** a dashed card with Open editor until the drawer is published.
- **Setup guide:** 5 tasks (layout, rewards, upsells, add-ons, publish), "3 of 5 done" with a
  progress bar, a Done chip and a button per row; it starts folded when everything is done. The
  editor opens at a section from `?section=design|rewards|upsells|addons|timer`.
- **Preview link and A/B test** are compact rows under "Try before it goes live"; the A/B card
  opens out to its full controls once a test exists.
- **Discounts card:** "n live, n off" for the discounts the app made, View discounts opens
  `/discounts?app=cart-upsell`. The Discounts list gained a "Made by app" filter
  (`managedBy` on `discounts.list`).
- **Help:** Need help? (WhatsApp chat with us) and Read the guide (`appGuideUrl('cart-upsell')`,
  the Apps page until the app has its own guide page).

### Upcart route by route (29 Nov, night)

Owner approved copying Upcart's admin route by route (layout, sections, controls; our words,
theme colours). Map and per-page differences: the session's `capture/upcart-routes.md`.

**1. Carts list (`/apps/cart-upsell/carts`).** A store now keeps many carts. Migration
**0279_cart_drawer_role** adds `cart_drawer.role` ('a' main cart, 'b' the A/B test's other cart,
null a draft), backfills it from the old oldest-row rule and adds a unique (store, role) index;
`drawerRows` reads roles, not row order. Run `db:migrate` before opening any Cart drawer page.
- Core `cart-upsell/carts.ts`: list, create (from scratch or a layout template), duplicate
  (discount ids dropped), rename, delete (a live cart must come off first; deleting an off main
  cart hands the main role to the newest other cart), Make live (`activateDrawerCart`: the cart
  becomes the main cart, the store's bundles, quantity breaks and post-purchase offer move over
  from the old main cart, then Publish writes its discounts and switches the old ones off; refused
  while an A/B test runs), Take off store, and Create test from the list (`startDrawerCartTest`:
  a draft cart or a copy of the live one becomes Version B at the chosen share, live at once over
  the live cart's money offers, so both arms still price the same).
- Ending a test now puts Version B back in the drafts instead of deleting it.
- `cartUpsell.state`, `saveDraft` and `previewLink` take an optional `cartId`; `carts`,
  `createCart`, `duplicateCart`, `renameCart`, `activateCart`, `deactivateCart`, `deleteCart` and
  `createTest` are new (activate and createTest are on the MCP confirm list).
- Analytics rows carry `drawer_id`: per-cart opens, orders and added revenue
  (`cartUpsellCartStats`), and `cartUpsell.analytics` takes `cartIds`.
- Page: All carts with the period picker, Live carts (Live / Test chips, Create test) with
  Upcart's dashed "no live cart" card, Draft carts with Create cart (scratch or template), each
  row with edit, preview on store, duplicate, rename, test, Make live / Take off store and a red
  delete (confirm). Edit opens `editor?cart=<id>`; Publish there on a draft cart makes it live.

**2. Editor in Upcart's layout (`editor?cart=<id>`).** A full page (no app tabs): top bar with
back to All carts, the cart switcher, rename, Show items in cart, Preview in store, status, Save
draft and Publish (Publish on a draft cart makes it the live cart). Left: Cart version (working
draft, or start again from the live version) over the module list in Upcart's groups and order
(General: Design, Header; Body: Announcements, Countdown timer, Tiered rewards, Recommendations,
Cart items, Upsells, Additional notes; Footer: Add-ons, Discount codes, You save, Cart summary,
Trust badges, Payment icons, Checkout button; then Settings: Custom code). Off modules show an
eye-slash; each module page has Active/Disabled with Enable/Disable. The drawer previews at full
height at its own width on the right, no frame.
- New modules: **Recommendations** (its own section now drives the empty cart's products,
  replacing the upsells' "show on empty cart" switch), **Additional notes** (a note box; checkout's
  order note starts with it, kept in the browser under `cu-order-note`), **Custom CSS / HTML**
  (`config.custom`; CSS nested under `.cu-drawer` with imports, url(), `<` and escaping braces
  removed by `scopedCss`; HTML through the Embed element's sanitiser).
- Hidden, with a note in Custom code: **Subscription upgrades** (no product subscriptions in our
  store) and **Express payments** (one-tap UPI lives at the top of checkout, which needs the
  address first).

**3. Discounts (`/apps/cart-upsell/discounts`, `discounts/new`, `discounts/<id>`).** Upcart's
page: Live and Draft discounts, Discount combinations, Create discount. The builder (Overall:
title and optional code; Triggers, up to two: specific products, specific collections, cart
total, cart quantity; Reward: free gift, cart discount % or ₹, free shipping) saves one row of
our discount engine owned by the app (`managed_by = 'cart-upsell-discount'`, separate from the
editor's reward tiers, which Publish manages), so checkout prices it like any discount. Publish &
exit makes it active, Save draft keeps it off. Mapping and its tests: `core/cart-upsell/app-discounts.ts`.
Combinations are kept in `store.apps.settings['cart-upsell']` (`app-settings.ts`) and written
onto every app discount. Not offered: Description (no field in our engine), Subscription and
Customer is logged in triggers (no subscriptions; no signed-in rule in the engine). A product or
collection trigger cannot pair with free shipping or a gift (the engine scopes those to the cart).
`discount.service.ts` exports `toRow` and `assertCodeFree` for it.

**4. Sticky cart (`/apps/cart-upsell/sticky-cart`).** Upcart's page: on/off switch and Save in
the header, Button design (icon bag / basket / cart, position bottom right or left, devices, show
on every page / product and collection pages / all but home, item count) and Custom CSS (scoped to
`.cu-sticky`), with a browser-frame preview. Colours are the theme's button colours (no pickers).
Saved in `store.apps.settings['cart-upsell'].sticky`; `liveCartDrawers` returns it and the store
layout mounts `CartSticky` (blocks `CartStickyButton`) in both the Liquid and our-theme branches,
never in a theme preview and never on cart or checkout pages. It is a link to `/cart`, so the
live Cart drawer opens on it, and without the drawer it opens the cart page.

**5. Analytics in Upcart's layout.** Left: Cart / Test tabs; Cart has a search, All carts, Live
carts and Draft carts; Test has the running test (live cart vs test cart) and a Past tests note
(ended tests are not stored). Right: the pick's name, the period with Compare (previous period,
last year or none), Added revenue with Add-ons / Upsells filter chips and CSV download, Cart opens,
Orders with a cart add, Conversion rate (orders with an add per open) with its line, the two
versions side by side for a test, and Top performing products (`cartUpsell.analyticsTopProducts`,
`analytics-products.ts`). All from the existing events: `cartUpsell.analytics` filters by
`cartIds`.

**6. Help (`/apps/cart-upsell/help`) and the app nav.** Upcart's Help & Support rows: Talk to us
(WhatsApp), Read the guide (`appGuideUrl('cart-upsell')`), then four short videos marked Coming
soon until they exist. App nav is now Home · Carts · Offers · Discounts · Sticky cart ·
Analytics · Help (the editor and setup are reached from the pages, not the nav).

Screenshots of ours were not taken: every page needs migration 0279 first. The pairs to shoot
are listed in the session's `capture/ours-vs-upcart.md`.
