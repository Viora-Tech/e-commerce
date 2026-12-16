# Waimers native v2: cards, the rest of the home page, footer and overlays (batches 3 to 5)

Local draft "Waimers native v2" only (`01a27cd5-b3a9-7669-9bd1-c0b631c22f43`), matched to "Live copy
(Zero Drift)" (`01a27a8a-fb5c-77f0-8622-bceba690dd4f`). Gap list: `2026-12-15-waimers-live-theme-local.md`.
Nothing pushed, released or written to the live shop.

Commits on dev: `ff977ebb0` (batch 3), `aaafbc5fb` (batch 4), `ff87c5ec9` and the commit of this note (batch 5).

## What changed

| Batch | On the page |
| --- | --- |
| 3 | Product cards in one box with picture, name, price and button. Shop the range: joined tabs beside the heading, wide View all bar, two across on a phone. Picked for you: square arrows at the left, tighter name. |
| 4 | Black promo tiles, next drops as one panel of rows, Find your match three across on a phone, Glasspad Lab, brand row, grey unboxing box, Mouse Notes cards that rise, community tiles, Discord panel, reviews header and wall. |
| 5 | Newsletter label size. Footer: rising help cards, quiet column titles over brighter links, logo and text in the middle on a phone, payment logos on white tiles (no American Express, as live), no sideways scroll. Phone bar, cookie banner and the three pop-ups are now our editable sections, not Liquid. |

Rewards button (Loyalty app): on a phone it now sits above the phone bar, the product page's sticky
Add to cart and the cart's checkout bar (`phone-layout.css`, `.kl-launcher`). This also applies to the
imported theme that is live today, once released.

Drop list pop-up: a long product name pushed the list past the card's edge; fixed for every theme.

## New settings

None has a default, so a saved theme draws as before: card `boxed`; grid `phoneGap`; button `bar` and
`clear`; tabs `joined`, `beside`; carousel `corner` with controls below; group `phoneWide`,
`phoneBottomPadding`, hover `raise`; text looks `kicker`, `itemTitle`, `columnTitle`, tone `faint`;
heading look `cardName`; divider `strong`; icon `muted`; social icons `square`; mosaic `black`; orbit
`phoneGrid`; unbox box `grey`; social post `lift`; rating `part`; review wall and photos `raised`,
`seconds`; menu `bright`, `tallLinks`, `noCookieLink`; payment icons `marks`; Mobile dock `tight`;
Signup popup `placeholder`; Cookie banner `noHeading`, `flush`, `solidAccept`.

Two changes have no setting: a footer no longer scrolls sideways under a full-width line, and a logo in
a group set to "Centre on a phone" now goes to the middle too.

## Measured against the live copy

Share of pixels that differ, light, pictures hidden (computer / phone). Text half a pixel off counts.

| Section | Before | Now |
| --- | --- | --- |
| Shop the range | 26.3 / 64.2 % | 0.2 / 1.3 % |
| Picked for you | 7.9 / 37.9 % | 0.5 (dark) / 2.2 % |
| Promo tiles | 71.4 / 73.6 % | 0.9 / 1.3 % |
| Next drops | 29.6 / 21.2 % | 0.7 / 7.5 % (0.25rem taller) |
| Find your match | 2.2 / 76.9 % | 0.4 / 1.4 % |
| Glasspad Lab | 13.3 / 43.2 % | 3.8 / 4.3 % |
| Brands | 57.6 / 86.1 % | 2.4 / 2.2 % |
| Unboxing | 7.3 / 7.6 % | 2.2 / 2.9 % |
| Mouse Notes | 4.5 / 3.3 % | 2.5 / 2.1 % |
| Community | 0.2 / 1.1 % | 0.4 / 2.0 % |
| Discord | 7.4 / 14.6 % | 6.9 / 13.3 % (the picture is cut at another width) |
| Newsletter | 2.9 / 24.1 % | 4.1 / 20.2 % (0.06rem lower; phone: see below) |
| Footer | 6.3 / 11.3 % | 1.6 / 5.3 % |

## Still different from live

- Newsletter on a phone: live has about 8.5rem of empty card under the form, a fault of the old theme. Left out.
- Country picker: live adds an Update button and cuts the country's name in half. Ours has neither.
- Cookie choices: live ticks Analytics and Marketing before the shopper does; ours start unticked and also list Necessary.
- Pop-ups: live has other words, the product's picture and a countdown on a product that is not out yet; our section has no such wording. The drop list tags say In stock or Notify, never New or Soon.
- Reviews: no "verified buyers" total and no product picture on a review card.
- Sold-out products show no sale percentage. Live's cards also rise as they scroll in; ours do not.
- A few icons (phone bar, help cards) come from our own set and are drawn a little differently.

## Not checked

- Reviews beside live: there are none in the local database. The section was drawn with made-up reviews in the browser only.
- The cookie banner inside the app: a theme preview never shows it. Its look was compared by placing its HTML in the page; its buttons were not clicked.
- The Rewards button with the app on: it is off locally, so the real button's HTML was placed in the page. The cart page was not checked.
- Sending the sign-up forms, and real phones.
