# Settings › Payments and Checkout laid out like Shopify's (1 Dec 2026)

Owner: "Payments need a complete revamp, checkout also need a revamp". UI only: no setting
changed meaning, default or payload; every setting is still reachable.

## Checkout (`components/settings/checkout-settings.tsx`, new `checkout-home.tsx`, `checkout-info-rows.tsx`)

The first screen is now Shopify's Checkout page, section by section (heading over its own card):

1. **Checkout style** (Shopify "Configurations"): "<store> checkout" with Active chip and Edit,
   opening Branding (logo, colours, type, order notes, live preview).
2. **Customer contact method**: mobile number always asked; email Required / Optional radios.
3. **Customer information**: Full name, Company name, Company GSTIN, Address line 2, each a row
   with its select (or switch) on the right. Same `fields` / `gstin` as the Form fields detail.
4. **Order processing**: archive cancelled orders switch.
5. **Abandoned checkouts**: link to Orders › Abandoned checkouts (we have no automatic email).
6. **Checkout language**: English and Hindi, "Edit checkout content".
7. **Advanced preferences**: Address collection (PIN code first switch), Add-to-cart limit (On/Off).
8. **Checkout rules** (ours): minimum order value, cash on delivery rules (to Payments), and the
   Recommended way to pay select.

Details that open in place keep their ids, so old links work: `contact`, `minimum`, `fields`,
`cod`, `cart-limit`, `content`, `branding` (`?open=` and `#anchor`).

Not copied (we have no such setting): marketing opt-in, tipping, automatic abandoned-checkout
emails, checkout rules apps.

## Payments (`components/payments/*`)

- Header: bare title like Shopify (only the "What's this?" link under it); Place a test order kept.
- No green "You can take payments" banner any more; the banner shows only when online payments
  are not possible (`status-banner.tsx`).
- Payment configuration: no description line, Shopify's order and names: Payment capture method,
  Payment method customizations, Gift card expiration, then ours (Supported methods, More, Bank
  transfer, UPI QR and fees).
- Provider page (`provider-page.tsx`, `provider-about-card.tsx`, new `provider-active-button.tsx`):
  "Connected account" section (how it is connected, what it is, Manage keys), a card of icon rows
  (fees, last payment, status or problems), then mode, capture, methods, Razorpay websites, and
  Activate / Deactivate at the foot, right-aligned like Shopify. The header keeps only More
  actions (Make main provider) when there are several providers.

Left as is: method marks are text ("UPI", "Cards") not brand logos (no logo set in the admin);
"Method" on manual methods keeps the shared menu's chevron; capture stays per gateway in a detail
(Shopify's dialog is store-wide with a "when fulfilled" option we don't have).

Checks: biome on touched files, lint:components clean for them, admin vitest (payments,
settings search, settings card) pass, `tsc -p apps/admin`.
