# UI polish rules on the shop's own screens (checkout, order, account)

Branch `ui-polish-themes` (from `origin/dev`). The "UI polish" rules in `docs/conventions.md`
applied to storefront screens that only React draws. Sections and pages that storefront-rs also
draws (every Blocks section via `puck-config`, the cart page, discount field, delivery estimate,
header, footer, product and collection pages) were not changed, so the page-parity corpora still
match; their rule breaks are listed below for a paired React + Rust change.

## What a shopper sees differently

1. Checkout, thank-you, pay, account and returns buttons keep their label on one line (shared
   `CK_BUTTON_PRIMARY` / `CK_BUTTON_SECONDARY` in `apps/storefront/src/lib/checkout-classes.ts`),
   and so does the "Apply" button beside a discount or gift card code.
2. On a failed payment, the row "Continue shopping / Choose another payment method / Retry payment"
   moves a button to a second row when they do not fit side by side, instead of squeezing a label
   onto two lines (phones already stacked them).
3. Codes show a slashed zero where the shop's checkout font has one: the code boxes of the sign-in
   code, the discount and gift card code field, the applied discount chip, the tracking number on
   an order, and the UTR (bank reference) on a bank transfer order.
4. The UTR field on the thank-you page uses 1rem text on phones, so iPhones no longer zoom in.
5. The insurance switch's knob slides with a transform instead of moving `left` (same look, smoother).
6. The edit and delete icons on a saved address (checkout) and the clear button in the help page
   search are full 2.75rem taps (were 2.5rem); the icons stay where they were.
7. The post-purchase offer's error line uses the theme's danger colour (`--color-danger`), falling
   back to the same red as before.

## Left for a paired React + Rust change (storefront-rs draws these)

- `packages/blocks/src/components/blocks-kit/kit-carousel-controls.tsx`: carousel dots use
  `transition-all` (Rust: `pages/render/blocks/home.rs`, `home_script.rs`).
- Backdrop blurs on repeated or large surfaces: `styles/component-product-card.css` (two, on every
  card), `component-product-overview.css`, `section-hero-carousel.css`, `section-logo-carousel.css`,
  `section-social-wall.css` (Smooth UI rule 2 / UI polish rule 21).
- Search boxes inside popup lists with `outline-none` and no focus style of their own:
  `store-phone-input.tsx` (notify-me block), `loyalty-referral-card.tsx` (read-only link field),
  `effects/animated-tooltip.tsx`.
- Cart drawer parts (`cart-drawer-rewards.tsx` animates `width`; `cart-drawer-notes.tsx` focus is a
  border colour only). Not to be published or changed without the owner.
- `styles/section-cart.css` keeps a `100vh` line, but only as the fallback before `100dvh`: fine.

## Checked and left as they are (React only)

- The two checkout list pickers (state, country) keep `outline-none` on their search box: focus
  never leaves it while the list is open and the caret shows it.
- Spinners and skeletons already stop under reduced motion; no stock colours, thin text, `100vh`,
  `transition-all` or backdrop blur in checkout, account, returns or help.
- Checkout pages have no page title of their own; they are private and `noindex`, so rule 16
  (public pages) does not apply.
- The chat widget (`components/inbox`) was not in this pass: its header icon buttons are 2.25rem.
