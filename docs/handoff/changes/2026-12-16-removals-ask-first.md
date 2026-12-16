# 16 Dec: seven removals ask first, and the polish audit's open list

Seven buttons deleted or disconnected on the first click. Each now opens the shared
`ConfirmDialog`: WhatsApp Disconnect, saved email template, Shopify import Disconnect, customer
login app keys, X keys, pixel token (its menu item is red too), Delivery options route setting.
A failed Shopify, login app or email template removal now shows an error message.

Test: `apps/admin/src/components/layout/removals-ask-first.test.tsx` clicks six of them. The route
setting was checked in Chrome on localhost (Cancel keeps it, Remove setting deletes it).

## Audit against `docs/conventions.md` "UI polish": found, not fixed

Nothing here is built. The owner picks what to fix.

Before the new Waimers theme is published:

1. Dark checkout: the order summary cannot be read. `checkout-palette.css`, the block
   `:root[data-theme="dark"] .ck` misses `--ck-glass-blob`, `--ck-glass-streak`,
   `--ck-glass-fill` and `--ck-card-surface` (the system-dark block has them). The live theme is
   fine: its checkout has no `data-theme` and follows the device.
2. Classes like `[&_.price__current]` do nothing (Tailwind reads `__` as a space), so sale prices
   are near-black on dark. `blocks-card-styles.ts`, `blocks-commerce-styles.ts`,
   `blocks-pdp-styles.ts:102-105`. Use `price\_\_current` with `String.raw`.
3. `border-(length:max(1px,var(--border-width)))` is invalid CSS, so fields have no border. Use
   square brackets. `blocks-browse-styles.ts`, `blocks-cart-styles.ts`, `blocks-pdp-styles.ts`,
   `blocks-card-styles.ts`.
4. Cut off on phones: collection name (`section-collection.css:112`), "Add to cart" in Picked for
   you (`blocks-pdp-styles.ts:134`), accessory menus (`product-page-styles.ts:115`), Remove in the
   cart (`blocks-cart-styles.ts:25`). On desktop, "ACCESSORIES" in the mosaic
   (`kit-mosaic-styles.ts:13`).
5. No focus sign on the product quantity (`component-quantity.css:45`) and the 404 search
   (`base.css:2072`).
6. Share title and description missing on the collections list, track order, rewards and 404 pages.

Admin:

7. List search box shows almost no focus (`resource-table/toolbar.tsx:109`); also the media library
   search and the analytics query editor.
8. Low stock is only an amber colour on the Products and Inventory lists.
9. Codes use the text font, where 0 and O look alike: inventory SKU, discount code, order line SKU,
   tracking number. Use `font-mono`.
10. "Select products" popup squeezes the name at 20rem (`select-products-row.tsx`). From code only.
11. Sign-in, invitation and onboarding pages have no title.
12. One-click stops that are not deletes: campaign Stop sending, affiliate payout Cancel, Stop
    AutoPay.
