# Quantity breaks app, phase 1

Built on `dev` from the Figma page 1095:163. Migration `0302_quantity_breaks` (applied to the
local DB and the test databases only). Not released.

**Release note:** `0303_storefront_stock_notify` was committed before `0302`. Drizzle skips a
migration dated before one already applied, so `0302` must go live in the same release as `0303`.
If `0303` goes first, renumber and re-date `0302`.

## What it does

- Its own app (Overview, Deals, Settings). A deal puts tier cards (1, 2, 3 or more, up to 6) on
  its products: % off, amount off each, or a set price for the whole set.
- Product page: radio cards above the buy buttons, one set of option pickers per item in the
  chosen card, different variants in one add. Works in our themes and in imported themes.
- Cart and checkout: chip on the line ("2 items · Save 10%"), struck price, "Add 1 more and save
  X", one discount row with the deal's name. The tier follows the quantity in the cart.

## How the price is worked out

- One calculation: `packages/money/src/quantity-tiers.ts` (`tierGroupsOf`, `tierAmount`). The
  discount engine uses it for the cart, checkout and order; the cards use it for their prices.
- A deal owns one automatic discount with `discount.tiers`. The highest tier reached sets the price
  of every item (with tiers 1/2/3, buying 5 gives all 5 the 3-item price). Each unit's price is
  rounded to a whole rupee.
- `discount.tier_count_mode`: `per_product` (default, variants of one product mix) or the deal's
  products together.
- Why not the Cart app's `goal_below` discounts per tier: those count all eligible items together,
  so "2 of the same product" would need a discount per product per tier, a set price cannot be said,
  and only one product discount applies to a cart.
- `discount_usage.tiers` keeps what each order bought, for Added revenue (units beyond the first in
  orders that used a tier).

## Where the code lives

- Server: `packages/core/src/quantity-breaks/` (deals, overlap, numbers, product deal, cart), engine
  in `packages/core/src/discounts/tiers.ts`, API `packages/api/src/routers/quantity-breaks.ts`.
- Table `quantity_break_deal` (names, words on the cards, pre-selected tier), RLS and the
  storefront cache trigger.
- Cards: `packages/blocks/src/components/quantity-breaks/`. The chosen card reaches the theme's own
  buttons through `packages/blocks/src/break-selection.ts`.
- Imported themes: `apps/storefront/src/components/product/liquid-quantity-breaks.tsx`.
- Cart: `apps/storefront/src/lib/cart-breaks.ts`.
- Admin: `apps/admin/src/components/apps/quantity-breaks/`, copy in `data/quantity-breaks.ts` and
  `data/hi/`.

## Good to know

- One live deal per product: a save or a resume is refused and names the other deal.
- With a live deal, the Cart app's old bars do not show for that product. Its discount still counts
  in the engine and wins if it is worth more.
- A product discount code replaces the deal in the cart when it is worth more; order and shipping
  codes add up with it.
- The Hono product page service hands a product with a live deal back to Next.
- Uninstalling the app pauses its deals. The Discounts page lists a deal's discount and sends
  edits to the app.
- The cards hide for pre-order, not-sold and sold-out pages.
- The count in the app bar follows a change through `apps/admin/src/lib/nav-counts.ts`.

## Not done

- Phase 2: free gift, add-on checkbox, countdown, A/B test, other layouts.
- The block's panel in the theme editor has not been looked at: locally the Themes list waits for
  ever when the queue server (Dragonfly) is off and the live theme has no picture
  (`themes.list` in `packages/api/src/routers/themes.ts`).
