# Payment gateway fees: real logos on the gateway cards

- The fee cards already drew `GatewayLogo`, which reads the shared `APP_LOGOS` map
  (`packages/core/src/apps/logos.ts`). Snapmint, Shopify and PhonePe were missing from it, so they
  fell back to a letter tile.
- Added `phonepe`, `shopify` and `snapmint` to `APP_LOGOS`, with the files in
  `apps/admin/public/app-logos/` and `apps/www/public/app-logos/` (the `app-catalogue` sweep checks
  both). Sources: PhonePe and Shopify from `apps/www/public/logos/` (Simple Icons, CC0), Snapmint
  from `public/emi-logos/snapmint-mark.png`. Credited in `THIRD_PARTY_NOTICES.md`.
- Side effect (intended, same logo everywhere): the Snapmint app tile on the Apps pages and the
  PhonePe row on Payments › Add provider now show the logo too.
- Still a letter tile: PayU and Stripe (no logo file anywhere in the repo).
