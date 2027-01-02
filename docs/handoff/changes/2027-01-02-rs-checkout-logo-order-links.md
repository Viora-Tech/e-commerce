# Rust pages: imported-theme logo and order links (2 Jan 2027)

Two reasons the Rust storefront handed pages back to Next on Waimers are gone.

## What changed

- **No logo on the checkout pages** (thank-you, invoice, balance). With no logo in Settings ›
  Checkout › Branding and none in the theme's brand, Next's `withThemeLogo` reads the imported
  theme's own header logo and its dark logo. Rust now does the same (`document::liquid_logo_pair`,
  split out of the existing `liquid_logo`) instead of handing back `:logo`. With no logo at all the
  store name is written, as `CheckoutBrand` does. `:logo` now only means a theme logo
  `ThemeSchema` would refuse.
- **Account order page links.** The GST invoices app's signed "Download invoice" / "Download credit
  note" links are drawn in a "Documents" card under Address and payment (as `OrderDetail` does).
  The signing code moved to `thank_you::load::gst_links`, shared with the thank-you page.
- **Affiliates.** Its "Share and earn" link only shows when the program is on and its invite mode
  is `invite`. Both pages now hand back `:order-links` only then (the enrol token is still not
  ported); with invites off, the app adds no link and Rust draws the page.

## Live effect

Nothing changes on live until the owner adds these page kinds to `STOREFRONT_RS_PAGES`.
