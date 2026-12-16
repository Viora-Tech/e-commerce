# Waimers: the real live theme on the local store, and the gap list for the native draft

Groundwork only: no block, admin or storefront code changed, and the live store was only looked at.
The native draft had been matched to the old theme, "Glide (imported)". www.waimers.in runs a
redesign of it ("Glide - revamp", now named "Zero Drift"). That theme is now on the local store as
an unpublished theme, **Live copy (Zero Drift)**, `01a27a8a-fb5c-77f0-8622-bceba690dd4f`.

## How to import it

```sh
bun run --env-file=.env scripts/waimers-native/import-live.ts <live-theme.json> \
  --settings <theme-settings.json> --apply
```

- Without `--apply` it does the whole import and takes it back. Running it again refreshes the same
  theme. It refuses a database that is not on localhost and a theme that is published.
- It copies "Glide (imported)", then replaces files, templates and settings: 10 files added, 18
  changed, 24 templates. The five binary files (social pictures) came with the copy; none missing.
- The two JSON files stay out of the repo. They are the output of the theme code and template reads.
- `shot-diff.ts` now compares with this copy. Two new options: `--no-media` hides pictures and
  videos on both sides but keeps their space; `--dark` visits as a device set to dark.
- In Git Bash put `MSYS_NO_PATHCONV=1` before a command with `--paths /pages/…`, or the path is
  rewritten to a Windows folder and the visit fails.

## Is the copy right?

Yes, for layout. Home, Mousepads, a product, About and the 404 were opened on the copy and on
www.waimers.in at 1440 and 390 wide (view only). Every theme section has the same height on both
except the ones below, and the styling looks the same by eye. This was not a pixel comparison.

| Different on the copy | Why |
| --- | --- |
| Product pictures missing or grey | The local Files rows are there but the files are gone from this PC. The theme's own pictures and videos were in the same state, so the copy reads those from the public CDN |
| "4.9 / 5" on home and "What customers say" on About are absent | No Waimers reviews locally, and both hide themselves without any |
| First hero slide has no product chip | Lofree Hyzen is not in the local catalogue |
| Other products, prices, stock, filters | Old local catalogue; live also has a Compare tick box on cards |
| Buy box shorter (no spec tiles, UPI price line, three fold-outs), Snapmint instead of card EMI | Local product details and app settings differ |
| Footer policy links: one instead of five | Policies not filled in locally; makes the phone footer 3.25rem shorter |
| No chat button | Inbox is off locally |

`/pages/software` does not exist locally (404), so that page was read from its code only. Blog and
article were not compared with the public site.

## How far the draft is from it

Pictures and videos hidden on both sides. "As is" is the draft as a visitor sees it today; "dark"
shows it in dark colours with motion on, which removes most of the colour difference and leaves
layout, type and shape. Heights are copy / draft in the dark run, in screen pixels.

| Part | Desktop as is | Desktop dark | Heights | Phone as is | Phone dark | Heights |
| --- | --- | --- | --- | --- | --- | --- |
| Announcement | - | 28 % | 32 / 36 | - | 29 % | 32 / 36 |
| Header | - | 28 % | 60 / 76 | - | 32 % | 56 / 76 |
| Hero | 10 % | 11 % | 856 / 788 | 13 % | 16 % | 796 / 732 |
| Promise strip | 97 % | 97 % | 96 / 47 | 93 % | 93 % | 312 / 47 |
| Pick your gear | 29 % | 29 % | 842 / 830 | 36 % | 36 % | 1089 / 1248 |
| Shop the range | 97 % | 24 % | 1250 / 1332 | 98 % | 70 % | 1712 / 4332 |
| Picked for you | 90 % | 98 % | 990 / 1027 | 97 % | 96 % | 1164 / 1440 |
| Video tiles | 93 % | 83 % | 885 / 825 | 89 % | 56 % | 1242 / 1118 |
| Next drops | 84 % | 84 % | 699 / 456 | 98 % | 98 % | 1099 / 1106 |
| Find your match | 99 % | 8 % | 1021 / 1020 | 100 % | 83 % | 546 / 2160 |
| Glasspad Lab | 23 % | 24 % | 591 / 519 | 48 % | 48 % | 1119 / 1699 |
| Brands we carry | 100 % | 2 % | 427 / 379 | 100 % | 3 % | 376 / 328 |
| Straight out of the box | 98 % | 3 % | 2881 / 2881 | 97 % | 30 % | 628 / 656 |
| Mouse Notes | 94 % | 94 % | 790 / 754 | 94 % | 94 % | 623 / 596 |
| From the community | 88 % | 44 % | 824 / 737 | 97 % | 38 % | 784 / 764 |
| Discord | 99 % | - | 665 / 686 | 96 % | - | 1019 / 1014 |
| Newsletter | - | 20 % | 388 / 322 | - | 29 % | 778 / 639 |
| Footer | - | 7 % | 613 / 605 | - | 16 % | 1191 / 1261 |
| Whole home page | 87 % | - | 11844 / 12065 | 88 % | - | 14857 / 21502 |

A dash was not measured: the work was cut short for the night. That is the dark figure for Discord
and for the whole home page, and the "as is" figure for the four parts around every page (measured
on About). For Discord and the whole page the heights are from the "as is" run.

Promise strip, Picked for you, Video tiles, Next drops and Mouse Notes stay white on a dark device:
their converted sections are fixed to the White colour scheme. Batch 0 should clear that.

Read the figures as a starting line, not a score: two sections of different heights slide out of
step, and everything below counts as different. "Reviews" cannot be measured without local reviews,
and "Latest drop" draws nothing on live or on the copy.

## What differs everywhere (fix first)

1. **Dark is the default.** Live opens dark for everyone until the shopper picks light. The draft
   follows the device.
2. **Font.** Plus Jakarta Sans for everything (already in our font list). The draft has Archivo and
   Figtree.
3. **Type.** Big, tight, sentence case, left aligned. The draft is capitals, centred, wide.
4. **Colours.** Dark: page `#0a0a0a`, card `#171717`, accent `#9b6fe0`. Light: page `#f4f4f6`, card
   white, accent `#6c3baa`. Four of the five schemes draw as the same plain page; only Purple
   stays its own colour.
5. **Surfaces.** Nearly everything sits on a card: hairline border, corners 1.125rem (card) or
   1.5rem (panel), soft shadow, often a faint purple glow. Groups have border, corner, scheme and
   frosted settings but no shadow or glow.
6. **Buttons.** 3rem tall, 0.75rem corners, purple with a light top edge, sentence case.

All of it comes from `snippets/revamp-*.liquid` in the copy; read those beside each section.

## Gap list

Size is the work left: S under half a day, M about a day, L more than a day, for a person.

### Around every page

| Part | What live does | Native piece | Missing | Size |
| --- | --- | --- | --- | --- |
| Announcement | Purple 2rem strip, social icons left, one moving line fading at both ends, sentence case | Announcement bar + Marquee + Social icons | Edge fade, smaller type | S |
| Glass header | Floating bar with a gap above, blurred, rounded, logo in the middle; on scroll it narrows to 60rem | Header (`crest`), Menu, Logo | A floating look, narrowing on scroll, menu left with logo centred | M |
| Menus, search, phone drawer | Floating rounded cards; a "more" menu holds theme switch, wishlist, account | Menu `panels`, Search `panel`, Phone menu `rows`, Menu button | Floating card look for all three | M |
| Phone bottom bar | Floating glass bar: Search, Shop, Wishlist, Account, Cart with count | Mobile dock (Zero Drift section) | Glass floating look; a Blocks version | S |
| Newsletter | Card with glow, heading left, interests and one joined email field right | Newsletter, Email signup with topics | Card look, joined field. Interest choices are still not saved anywhere | S |
| Footer | Three help cards, brand text and four columns, payment marks as white tiles, country picker, back to top | Footer, Menu, Payment icons, Country picker | Card look, brighter payment tiles | S |
| Cart drawer | Side panel in the same dark surface | The Cart app's drawer (`cart-upsell/cart-drawer-*`) | Not matched yet. Owner keeps that drawer unpublished while testing | M |
| Cookie banner, 3 pop-ups | Bottom bar; corner, centre and feed pop-ups | Cookie banner and Signup popup (Zero Drift sections), Pop-up | New look; check the triggers (exit, scroll, time, page type) | M |

### Home

| Part | What live does | Native piece | Missing | Size |
| --- | --- | --- | --- | --- |
| Hero, 5 slides | Full-height films under the header, rounded bottom corners, square arrows and "01 / 05" bottom right (top right on phone), short bars in the middle, product chip bottom left. 8 seconds or more a slide; the sale slide plays its film to the end | Carousel (film controls), Slide, Slide number, Product link | The fifth slide, arrow position and shape, per-slide "play to the end", contained video with faded sides | M |
| Promise strip | One card, five cells with icon tiles; stacked on phone | Groups + Product count | Cells with dividers; stacking instead of moving on phone | S |
| Pick your gear | Panels with hairline edge, line as a chip, purple Shop button, shorter on phone | Expanding panels | Chip and button looks | S |
| Shop the range | Heading left and joined tab bar right, cards, wide "View all" bar with arrow key; two across on phone | Tabs, Product card | Joined tab look, the card, the bar button. **Two across on phone: the draft shows one, 2.5 times as tall** | M |
| Product card | Boxed card, glow behind the picture, dark chips, small heart tile, action slides up over the picture with a mouse | Product card blocks | Boxed look, chip look, slide-up action | M |
| Picked for you | One large panel, arrows and dots bottom left | Carousel + Product | Panel look, controls inside | S |
| Reviews | Big score, photo browser (8 s each, waits under the mouse), tilted wall | Rating, Reviewers, Review photos, Review cards | Type, card look, timing | S |
| Video tiles | Edge to edge, 1.5rem corners, title rises on hover | Mosaic, Tile | Width and corners | S |
| Next drops | One card of rows: date, name and line, status and link | Groups | A row layout instead of cards | S |
| Find your match | Circles around a heading; on phone three across above it | Orbit, Headline | **Phone: the draft stacks six large circles, about four times as tall** | M |
| Glasspad Lab | Inset dark panel, intro left, eight brands right; two across on phone | Groups, Brand tile | Inset panel, left text, two across on phone | S |
| Brands we carry | Moving row of logo tiles | Marquee, Image | Tile look. With reduced motion the draft stacks every logo on its own line | S |
| Straight out of the box | Box opens as you scroll | Unboxing, Gift box | New box colours, heading | S |
| Mouse Notes | Eight cards, series line in purple | Posts, Post card | Card look | S |
| From the community | Five tall tiles, follow icons right | Marquee, Social post | Corners, heading row | S |
| Discord | Inset rounded panel, stars, four perks | Section (stars), Groups | Inset panel | S |
| Latest drop | Draws nothing today | Product | Nothing to match; keep hidden | - |

### Store pages

| Part | What live does | Native piece | Missing | Size |
| --- | --- | --- | --- | --- |
| Product | Lit gallery 60 %, buy box in a card: rating, price, EMI strip, UPI price line, stock bar, buttons, spec tiles, trust tiles, WhatsApp row, fold-outs. Then tabs (Accessories, Description, Reviews), related, floating buy bar, size guide and size table where a product has them | Product information with its blocks, Related products, Accordion, Tabs, Sticky bar | UPI price line and its sheet, stock bar, spec tiles from product details, accessories tick list, card look, size guide and table as blocks (they exist as Zero Drift sections) | L |
| Collection | Tall banner with glow, huge name, count chip; sticky filter card; sort menu; 4 across on very wide screens; related collections row | Collection page blocks, Collection list | Banner look, sticky filter card, Compare tick box | M |
| Search | Large heading, field and button, then the same filters and grid | Search page blocks | Same looks as Collection | S |
| Cart | Lines and a summary card, payment marks, empty state | Cart page blocks | Card look, payment marks, empty state | S |
| Blog | Banner, cards | Posts, Post card, or the standard Blog section | A Blocks blog page that follows the current blog, with paging | M |
| Article | Narrow column, tag chip, then the numbered series list | The standard Blog post section | A Blocks article page (title, date, picture, body) and a series list | M |
| 404 | "404" spelled in product photos, button, quick links | The standard 404 section | The photo digits | M |

### Pages

| Part | What live does | Native piece | Missing | Size |
| --- | --- | --- | --- | --- |
| Plain page | Narrow reading column | The standard Page section | Page text as a block with the reading look | S |
| about | Full-width photo with the headline on it, stat card, review stack, founder photo, photo grid that opens large, three year cards, Discord | Hero, Stat, Image with text, Groups, Discord from home | Review stack, photo grid that opens large | M |
| contact | Form card beside a details card | Contact form, Form, Groups | Two-card layout | S |
| faq | Banner, ten numbered questions | Accordion | Numbers, round toggle | S |
| reviews | Score block, then every review | Rating, Review photos, Review cards, All reviews | Match the look | S |
| hall-of-fame | Banner, numbered product grid | Product grid, Product card | Outlined numbers over each card | S |
| find-your-match | Banner, three starter cards with answer chips, help form | Groups, Button, Form | Chips that carry the answer to the guide | M |
| guide-mouse, -keyboard, -pad | Quiz with a live count of matches, three picks, "what matters" cards, help form | Product card, Groups, Form | The quiz block (answers are product tags, result is a filtered collection) | L |
| roadmap | Line with dots, month on the left, status chips, 14 entries | Timeline (starter kit) | Month column, status colours, line that fills | M |
| preorder-updates | Batches grouped by month: expected date, status, tracking link | Groups | A batch card with a status | S |
| tracking | Sign-in card, recent orders with stages, stage key, questions | The storefront's own track-order parts, Accordion | Recent orders and stages as a block | M |
| wishlist | Saved products from the shopper's browser | The storefront's wishlist grid | The same as a block | S |
| software | Download links from product details | - | A list built from a product field. Add the page locally first | M |

## Suggested batches

Batch 0 goes first and alone. After it, the rest share no files, provided batch 0 does its file
splits. Product card (3) should be finished before 6 and 7, which show it. Paths are under
`packages/blocks/src` unless they start with `convert/` (`scripts/waimers-native/convert/`).

| Batch | Covers | Files it owns | Size |
| --- | --- | --- | --- |
| 0 Base look | Draft takes its files, templates and settings from the copy, then the converters run again; dark default, font, colours; shadow and glow on groups; headings and buttons | `seed-draft.ts`, `convert-home.ts` (so it can convert any page), `convert/kit.ts`, `convert/index.ts`, `core/src/theme/waimers-blocks.ts`, `blocks-theme.tsx`, `blocks-theme-fields.tsx`, `blocks-theme-styles.ts`, `blocks-group`, `blocks-heading`, `blocks-button` | M |
| 1 Header | Announcement, glass header, menus, search panel, drawer | `blocks-theme-page.tsx`, `blocks-header-*`, `blocks-menu-*`, `blocks-mobile-menu`, `blocks-search-panel`, `convert/announcement-bar.ts`, `convert/header.ts` | L |
| 2 Hero and top of home | Hero, promise strip, gear panels | `kit-carousel*`, `kit-film-controls`, `film-styles.ts`, `blocks-slide*`, `kit-panel*`, their `convert/` files | M |
| 3 Product card and tabs | Card, Shop the range, Picked for you | `blocks-theme-card*`, `blocks-card-*`, `kit-tabs*`, `kit-product*`, `convert/product-card.ts`, `tabbed-products.ts`, `featured-carousel.ts` | M |
| 4 Rest of home | Reviews to Discord, ten sections | `kit-mosaic*`, `kit-orbit*`, `kit-marquee*`, `kit-post*`, `kit-unbox*`, `kit-social-post`, `kit-review*`, `kit-brand-tile`, their `convert/` files | M |
| 5 Footer and overlays | Newsletter, footer, phone bar, cookie banner, pop-ups | `blocks-footer-*`, `blocks-email-*`, `blocks-payment-icons`, `zero-drift/mobile-dock`, `cookie-banner`, `signup-popup`, `convert/newsletter.ts`, `footer.ts` | M |
| 6 Product page | Product page | `blocks-theme-product.tsx`, `blocks-pdp-*`, new `convert/product-*.ts` | L |
| 7 Listing and cart | Collection, search, cart, cart drawer | `blocks-theme-browse.tsx`, `-search.tsx`, `-cart.tsx`, `blocks-browse-*`, `blocks-cart-*`, `cart-upsell/*` | L |
| 8 Content pages | Plain, about, contact, faq, reviews, hall-of-fame, blog, article, 404 | New files only: a photo grid, review stack, article, series and 404 block | L |
| 9 Tool pages | Guides and quiz, find-your-match, roadmap, preorder-updates, tracking, wishlist, software | New files only: quiz, timeline, batch, tracking, wishlist and downloads blocks | L |

Files several batches would otherwise touch; batch 0 should deal with them:

- `blocks-kit-groups.tsx` holds Carousel (2), Tabs (3) and Marquee (4): split it in three.
- `blocks-theme-chrome.tsx` holds Menu and Logo (1) and Email signup and Payment icons (5): split in two.
- `blocks-kit-social.tsx` and `blocks-kit-store.tsx` stay with batch 4.
- The lists of block names (`blocks-kit-types.ts`, `blocks-kit.tsx`, `convert/index.ts`) and the
  shared words (`data/blocks-kit.ts`): add the new names once in batch 0, and let each batch keep
  its own words file.

Every new setting needs no default, so saved themes draw as before.

## Before starting batch 0

- The draft's home page holds an unsaved Customize draft and an extra Image banner at the bottom.
  `convert-home.ts` stops if that draft holds real edits: ask whether they are wanted.
- The draft's own pictures point at files missing from this PC. Taking its settings from the copy
  fixes the theme's pictures; product pictures need the local Files restored.
- Add a few local reviews so both review blocks can be checked.
