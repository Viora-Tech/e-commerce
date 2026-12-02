# Settings › Checkout › Customize: full-screen checkout editor over the real checkout

Copied from Shopify's checkout editor (Settings › Checkout › Edit):

- Route `/settings/checkout/editor` in the `(editor)` group (full screen, no admin chrome):
  `components/settings/checkout-editor.tsx`. Top bar: Exit (back to Settings › Checkout),
  Sections / Settings panel buttons, the page switcher (Checkout; Thank you listed but disabled,
  "Soon"), Desktop / Mobile, Discard (when dirty) and Save. Save writes the whole checkout
  settings with `checkoutSettings.save`, exactly as Settings › Checkout does.
- Settings panel: every existing branding setting (logo, accent, pay button colour, font,
  corners, order summary background colour / image, order notes, trust line) via the new shared
  `checkout-branding-fields.tsx`. Sections panel (`checkout-sections-panel.tsx`): Header / Main /
  Order summary / Footer rows, each opening the Settings card that styles it; fields, wording and
  rules stay in Settings › Checkout (linked).
- Preview = OUR real storefront checkout: storefront route `/checkout-preview`
  (`app/-s/[storeId]/checkout-preview/page.tsx`) renders the real `CheckoutForm` with the store's
  settings, ways to pay, policies, sign-in and look, over a sample cart of the store's first two
  active priced products (`lib/checkout-preview-cart.ts`, never saved). It needs the theme editor's
  signed preview token (`store.getTheme` → `previewToken`, checked against the route's storeId).
  `components/checkout/checkout-preview.tsx` says `checkout-preview:ready` to the admin and redraws
  on every `checkout-preview:apply` (branding validated with `CheckoutBrandingSchema`); it stops
  every form submit, so no order can be placed. Protocol: `@commerce/core/theme-preview`.
- `/checkout-preview` is outside `/checkout` on purpose: `/checkout/*` refuses all framing (D-01,
  `isIsolatedStorePath`). It counts as a checkout path for `isCheckoutPath`, so the theme's
  header/footer and imported-theme shell stay off it.
- Settings › Checkout: the Style card's button and the settings search now open the editor; the
  inline Branding drill-in (with the hand-drawn preview) is gone from Settings › Checkout.
- Left as is: a rollout's branding change (`rollout-branding-change.tsx`) still uses
  `CheckoutBrandingSettings` with the old sketch preview (`checkout-branding-preview.tsx`).

Not built yet (Shopify has them): Thank you / Order status / customer account pages in the page
switcher, Shopify's per-section click-to-select in the preview, undo/redo, the Apps tab, header
background colour and input-field style settings, Checkout layout (one-page vs three-page).
