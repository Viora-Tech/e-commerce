# Returns: "Return or claim" links, closed page, rule product counts

Committed straight to `dev`. Follows `2026-12-22-returns-rules.md`, `-returns-page.md` and
`-returns-admin.md`.

## What changed

- **Zero Drift footer** (`packages/blocks`): help cards go up to 4 (editor `max: 4`, label "Help
  cards (up to 4)"). New default 4th card "Return or claim" → `/returns` (icon `swap`, new "Return"
  icon option). With exactly 4 cards the row gets `footer__help--4`: 2 x 2 on phones (icon over
  the words, no arrow), 2 x 2 from 750px, 4 across from 990px (`section-footer.css`).
- **Footer link follows Settings → Returns**: the storefront layout drops any help card linking to
  `/returns` when returns are off online or `showLink` is off (`lib/returns-link.ts`,
  `layoutData` now reads `store.returns`). The Blocks footer's "Return or claim" quick link
  (`blocks-footer-styles.ts`) is NOT filtered: it sits deep in nested Group/Link blocks; the
  merchant removes it in Customize.
- **Delivered email**: "Return or claim" as a quiet link under the order button (a `links` block
  when there is no button) and a plain-text line. `TemplateData.returnsUrl`
  (`https://<store domain>/returns?order=N`) is filled in `buildTemplateData` only when the store
  has a storefront URL, the order is not a draft, `policy.enabled` and `showLink !== false`.
  Only `delivered` draws it (shipped/out-for-delivery are too early to return).
- **/returns when returns are off** (`policy.enabled` false, "Let customers ask for returns
  online"): "Returns aren't open online" + WhatsApp and email buttons from the store's contact
  phone / contact email (`returnsContact`, cached per store as `returns-contact`). Before, the page
  stayed open while exchanges or warranty claims were on; now `enabled` alone decides.
- **Rule rows**: `listWarrantyRules` adds `productCount` (brand and collection rules; null for a
  product rule): two grouped counts (brand by `lower(trim(vendor))`, collection by
  `collection_product.collection_id`), not archived, not system test products. Admin shows
  "Brand · 12 products" (Hindi "12 प्रॉडक्ट").

## Live Waimers theme (owner)

The live Waimers storefront uses the imported Liquid theme: its footer is
`sections/footer.liquid` (help_card block `"limit": 3`) + `assets/section-footer.css` (3-wide
grid) + the saved `sections/footer-group.json`. None of the code above reaches it. To get the card
on live: in the theme's code editor raise the help_card limit to 4 and add the 4-card grid CSS
(same rules as `footer__help--4` above), then add a "Return or claim" help card → `/returns` in
Customize. The Liquid card is not hidden by `showLink`. Zero Drift themes already saved also keep
their saved 3 cards: add the 4th in Customize.

## Checks

- vitest: core `returns/warranty.test.ts` (16), `notifications/deliver.test.ts` (12);
  notifications `blocks`, `templates`, `design` (101); blocks footer tests (22); storefront
  `returns-link`, `returns-access`, `returns-choices`, `returns-actions`.
- tsc (TS 7): notifications, blocks, storefront, admin clean; core only the 2 known errors.
- biome on the changed files, `lint:shadcn`: clean.
- Not tried in a browser.
