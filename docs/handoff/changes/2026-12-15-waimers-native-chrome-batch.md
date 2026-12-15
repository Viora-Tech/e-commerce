# Waimers draft theme: lighter home page, and the pieces around every page as blocks

Local draft theme "Waimers native (draft)" only; nothing live changed. The imported sections stay
in the draft, hidden, beside their converted twins (`KitSection-wm-<key>`).

## Home page weight (zipped HTML, dev server)

| After | KB |
| --- | --- |
| Start | 318 |
| Blur previews only on pictures that load at once | 254 |
| Product data sent once and trimmed | 244 |
| Tabs and slides behind the first load later | 160 |
| Announcement bar, header, newsletter and footer converted | 172 |
| A marquee's row described once | 167 |

The goal of 150 is not met. About 20 KB of the 167 is debug data only the dev server sends. The
last rise is structural: imported (Liquid) markup is sent once (`lib/liquid-slots.ts`), a block
section twice, as HTML and as React data. Sending a static block section once, the same way, is
the next big saving (block rows are about 35 KB of the page).

- Later tabs and slides are drawn just before they are seen (`kit-later*.tsx`); the theme editor
  always draws every one, so each stays selectable and in Layers.

## Pieces around every page

Converters: `scripts/waimers-native/convert/{announcement-bar,header,newsletter,footer}.ts`, run
with `convert-home.ts --template header|footer --only <key> --apply`.

Difference from the live theme on `/pages/about` (desktop / phone): header 0.23 % / 0.49 %, footer
3.95 % / 2.83 %, newsletter 2.99 % / 17.56 % (live has an empty strip under the phone form, not
copied), announcement bar 13.09 % / 16.09 % (the moving text stands at another point).

New shared settings, all without a default so saved blocks draw as before:

- Header: rounded top corners that square off when it sticks (`crest`).
- Menu: `panels` (full-width sub-menus) with products beside the links (`preview`).
- Phone menu: `rows` with sub-menus three deep, an account row, and blocks at the top and bottom.
- Search icon: `opens: panel` (popular searches, brands, products, collections, results as typed).
- Cart icon: `look: filled`; its count carries `data-cart-count` for an imported theme's script.
- New blocks: Menu button (`KitDropdown`), Menu row (`KitMenuRow`), Country picker.
- A block picked in Layers inside a closed panel, accordion or phone drawer is opened on the canvas
  (`lib/liquid-design-boxes.ts`).
- `GET /api/collection-preview?handle=&limit=&collections=` feeds the panels; same password lock and
  rate limit as the search suggestions (shared in `lib/catalog-api.ts`).

## Known gaps

- The menu button says "Account" to everyone; live says "Sign in" until the shopper signs in, and
  greets them after.
- The cart icon does not pulse when something is added.
- The newsletter's interest choices are not saved anywhere, on live either (needs storage).
- The theme's cart drawer, phone dock, cookie banner and pop-ups are still imported sections.
