# Delivery options: product rules can hold single variants

Owner, 30 Nov 2026: the Skates rule (Fixed ₹99) should hold only the packs of 20 and 40 of
"ClawGear X Waizowl Skates"; the packs of 80 and 160 fall to General (Free, Delhivery Surface).

- **Data** (`packages/core/src/shipping/delivery-options/config.ts`): a `products` target takes
  an optional `variants: { [productId]: variantId[] }`. A product not listed holds every
  variant, so saved rules parse and match as before. No migration (rules are a JSON setting).
- **Matching** (`rules.ts`): `CartItemFacts` gains `variantId`; `cartItemFacts` (service.ts) now
  returns one fact per cart variant. A rule with picked variants matches only those; any other
  variant of the product falls through to the next matching rule. `ruleSpecificity(rule,
  productId?)` (config.ts) ranks picked variants (4) above product (3), collection/tag/type (2)
  and all (1), per cart line, so a mixed rule (one partly picked product + whole products)
  only counts as a variant rule for the partly picked product. Used by `matchRules`,
  `cartRulePrices` and the admin's rule order.
- Booking (`booking.ts`) and admin Try a PIN with picked lines (`admin.ts`) read facts per
  variant too. Rule splits (`rule-split.ts`) group lines by `lineKey` (variant id, else product
  id), so two variants of one product can ship in different parcels.
- **Admin**: the rule dialog's Browse picker (`rule-pick-tabs.ts`, products from
  `products.pick`) gives products with more than one variant a › to expand them; the shared
  `ResourcePickDialog` / `ResourcePickRow` support it (`resource-pick-variants.ts`, opt-in by
  rows carrying `variants`; other pickers unchanged). Ticking the product ticks all variants,
  unticking one leaves a dash. The card and field say "1 product · 2 variants"; Rule order
  names such a rule "(some variants)" and sorts it above product rules.
- Tests: `rule-variants.test.ts` in core and in admin delivery-options,
  `pickers/resource-pick-variants.test.ts`.

Owner set-up on live after the release: edit the Skates rule, Browse, expand ClawGear X Waizowl
Skates, untick the 80 and 160 variants, Done; turn off "free above ₹450"; save.
