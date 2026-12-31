# Cart drawer on Rust pages, and the add-to-cart animation (31 Dec)

Branch `feat/rust-cart-drawer-motion`. Owner asked for "all": the drawer on pages Rust draws, the
add-to-cart animation (option 3, one plain script for every page) and an Off / Simple / Fly
setting in the Cart & upsell app.

## What shoppers and merchants will see

1. **Rust and plain HTML pages, store with a published Cart & upsell drawer:** Add to cart (the
   Blocks product page, its sticky bar, a theme's own product form) and a click on the header's
   bag open the same Cart & upsell drawer the React page opens: same version (A/B arm), same
   lines, upsells, rewards, discount code, Open on add, checkout. Closing it updates the Blocks
   header's cart count.
2. **Rust and plain HTML pages, store with no published drawer (Waimers today: its drawer is
   unpublished on purpose), or a published drawer that this shopper does not get (A/B arm) or
   whose frame does not answer in 6 s:**
   - **Blocks theme page drawn by Rust** (owner, 31 Dec, branch `feat/cart-motion-stay`): after
     Add to cart (product page, sticky bar, a card's Quick add) the shopper **stays on the page**.
     The animation plays (Simple: press and tick; Fly: the picture flies to the header's cart
     icon) and the header count updates. The shim's config carries `"cartStay":true` (Rust:
     `blocks.is_some()`). The imported shell's own forms (`/cart/add.js` through the shim) still
     open the cart page.
   - **Imported theme page** (Rust without Blocks, and every plain HTML page): the cart page
     opens, as `ThemeCartAdded` does on Next.
   - **Next does the same now** (owner, 31 Dec, branch `feat/cart-stay-everywhere`): with no
     drawer, a Blocks theme inside its imported shell no longer renders `ThemeCartAdded`
     (`app/-s/[storeId]/layout.tsx`, `cartAdded`), so Add to cart on a Next product page or a
     card's Quick add leaves the shopper on the page too. The header's count updates because
     `addLineAction` calls `revalidatePath('/', 'layout')` (`lib/cart-actions.ts`), which redraws
     the layout and its header with the new `cartCount`. Imported themes without Blocks keep the
     jump to the cart page; Buy it now still goes to checkout (`window.location.assign`).
   - A Blocks card's Quick add on Next now announces the add itself with its button
     (`blocks-card-quick-add.tsx`, through `addLine`), because the button is disabled while adding
     and so is no longer the focused one the animation fell back to: before, the press and tick
     did not play on a card.
3. **Every storefront page, every store (Simple, the default):** after an add the button dips to
   0.97 and springs back, a tick draws itself over the button and fades away (about 1 second), and
   the header's cart badge pops when its number changes. Nothing else moves.
4. **Fly (Cart & upsell app › Design › Add-to-cart animation):** also a copy of the product picture
   flies in a small arc into the new line's picture in the drawer (or into the header's cart icon
   when no drawer opens), a pop and one shine where it lands, and the badge number and the
   drawer's Checkout total roll like an odometer.
5. **Off:** no animation.
6. Nothing moves for shoppers with "reduce motion" on.
7. **Admin, Cart & upsell editor › Design:** a new "Add-to-cart animation" row with Off / Simple /
   Fly (Hindi too), its help in the (i) tip. New and existing carts read Simple.
8. A store with the sticky cart button on, or a browser that opened a drawer preview link, now
   gets the React page instead of the Rust or plain page (Rust drew neither; the React page does).

## How it works

- The drawer is the React page's own `CartUpsellDrawer`, drawn by Next in a same-origin, see-through
  frame at `/cart/drawer-frame` (`app/-d/[storeId]`, `components/cart/cart-frame.tsx`), the
  pattern of the Inbox chat frame. The loader (`CART_FRAME_LOADER` in `lib/cart-frame.ts`) sits
  inside `liquidShim`, on only when the shim's config has `cartFrame` (set by the plain page and
  Rust, `true` when the app is installed and Version A is live). It warms the frame on the first
  press of a button or the cart link, passes adds and bag clicks on, shows the frame only while
  the drawer is open (page scroll locked, focus moved and given back), hides the theme's own cart
  (`THEME_CART_HIDE_CSS`, moved to `lib/cart-frame.ts`), and opens the cart page when the frame
  says this shopper gets no drawer or does not answer in 6 s. Links in the drawer open in the
  page (`<base target="_top">`).
- `CartUpsellDrawer` also opens on `commerce:cart-open` (the frame's bag click) and sets the
  page's animation level. Drawer lines carry `data-cu-line` / `data-cu-thumb`, the Checkout total
  `data-cu-total`, for the animation.
- The animation is `CART_MOTION_SCRIPT` (`lib/cart-motion.ts`), Web Animations only, overlays on
  `<body>`, no change to page markup: appended to `liquidShim` (imported-theme React pages, plain
  pages, Rust via `generated/shim.js`), `CartMotionScript` in our own themes' layout and in the
  frame. `announceCartAdded(detail)` now carries `{ button, image, variantId }`; all callers pass
  what they have; the shim passes the focused button; Rust's product and sticky-bar scripts pass
  the button and variant (the sticky bar did not announce the add at all before).
- Schema: `design.addAnimation` (`'off' | 'simple' | 'fly'`, default `'simple'`) in
  `packages/core/src/cart-upsell/schemas.ts`.
- Parity: the shim config gains `"cartFrame":true|false` on both the plain page (`render.ts`) and
  Rust (`document.rs`); `generated/shim.js` regenerated by `gen_static.ts` (only that file
  changed). No paired section markup changed, so no corpus needed regenerating.

## Checks run

- `feat/cart-stay-everywhere`: storefront vitest (cart-frame, cart-upsell-drawer, liquid-shim*,
  liquid-defer, routing, plain-html): 19 files, 219 tests passed; blocks vitest
  (`cart-add-refusal`, new test: a Blocks card announces once with its button, fails without the
  fix; `blocks-card-options`): 2 files, 16 tests passed; blocks tsc clean; storefront tsc: only
  errors from the forms and affiliates plugins being older in the copy used to run it, none in the
  touched files.

- `cargo test` (storefront-rs): 351 passed, 6 ignored; after `cartStay` and the merge with dev:
  355 passed, 6 ignored.
- After `cartStay`: the same vitest files, 18 files, 216 tests passed (6 new: Blocks page stays
  with no drawer, with no drawer for this shopper and on timeout; the shell's own form still opens
  the cart page; a card Quick add reaches the drawer; Fly from a card lands on the header icon).
- vitest (storefront): `cart-frame.test.ts` (new: no-drawer jump, frame load/ready/add, show and
  hide, bag click, no-drawer and timeout fallbacks, Off and reduced motion, routing),
  `cart-upsell-drawer.test.ts`, the `liquid-shim*` and `liquid-defer` tests, `routing.test.ts`,
  `lib/plain-html/*`: 18 files, 210 tests passed.
- tsc (TS 7): storefront, admin, blocks clean for these changes; core's only error is an existing
  one in `market-currency-payment.test.ts`.
- `lint:shadcn` clean.

## Not checked / left

- `feat/cart-stay-everywhere` (Next stays too): no browser run. Whether the badge pops on Next
  depends on the order of the redraw and the event: the layout's redraw arrives with the server
  action's answer, and the animation watches the badge for 4 s from the event; if the new count is
  already drawn when the event fires, the button's press and tick play but the badge does not pop.

- No browser run (no dev servers on this machine): the frame, the flight and the drawer on a real
  Rust page need a look on localhost or dev.
- Whole-document parity (`whole.py`) needs both servers; not run.
- Rust says "drawer live" when Version A's `live` column is set; Next also needs it to parse. A
  broken stored config would make the plain page write `cartFrame:false` and Rust `true` (the frame
  then answers "no drawer" and the add still opens the cart page).
- After the drawer closes, only the Blocks header's count is refreshed; an imported theme's own
  badge keeps its number until the next page.
- Card Quick add (`blocks/card_script.rs`, on dev) sends `commerce:cart-added` with its button
  and variant: the frame gets it (the drawer opens on it) and the animation plays from it.
- Fly can only be chosen in a drawer version, so a store with no published drawer (Waimers) gets
  Simple; a shopper who gets no drawer also keeps Simple.
- The store layout (`app/-s/[storeId]/layout.tsx`) was already over the 500-line hard cap
  (501 lines on dev); this adds 2 lines (the animation script tag).
- The animation script is about 11 kB unminified, inline on every page.
- The Bun + Hono product page still jumps to the cart page on add whatever the drawer app says.
