# Settings › Payments › Add payment provider copies Shopify's flow

- "Add provider" / "Choose a provider" on Payments now opens a full page,
  `/settings/payments/providers` (`add-provider-page.tsx`), like Shopify's "Third-party payment
  providers": a filter field, a filter button with a payment-method checkbox list in a popover
  (UPI, Cards, Netbanking, Wallets, Pay later / EMI; Clear), and one row per provider (logo, name,
  Connected / Coming soon, "Fees · …", method marks, chevron). Empty state when nothing matches.
- A row opens the provider's page (`/settings/payments/providers/<id>`). Not connected yet (or not
  shipped) now renders `provider-preview.tsx`, Shopify's pre-install provider page: name with its
  ways to pay under it, Connect top right (Shopify's Install: installs the app if needed, then the
  connect page), a folding "About <name>" card (fee line + what it is), and a Payment methods card.
  Coming-soon providers (PhonePe, PayU) show the badge and no Connect.
- `add-gateway-dialog.tsx` removed (its delete landed in the previous Domains commit by accident;
  this commit is the one that makes dev build again). `MethodMark` moved to its own file.
- Manual methods (COD, UPI ID, bank) keep their existing "Method" menu, which is already Shopify's
  manual-method flow.
- Not copied: Shopify's "Contact provider" button and the payment-capture row (we keep capture on
  the connected provider page; showing it before connecting would be invented data). Shopify's
  separate "Add payment method" page (search by method / by provider tabs) is covered by the
  filter + search on the one list.
- Copy: `addProviderContent` in `data/payment-providers.ts` (+ Hindi).
