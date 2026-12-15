# Waimers native home page: the next sections (15 Dec 2026)

The local draft theme "Waimers native (draft)" gets its next home sections as trees of Blocks
groups and blocks. Compare side: the imported theme "Glide (imported)" (`shot-diff.ts` finds it by
name, and `--live-theme <id>` picks another). Nothing is published.

## Tabbed products

- `scripts/waimers-native/convert/tabbed-products.ts` and `product-card.ts` (the Waimers card as
  the shared card tree). Differs from live by 1.50 % on a computer and 1.19 % on a phone.
- New blocks: `KitTabsHeading` (rolls through the tab names) and `BlocksCardWishlist` (the heart;
  inside an imported theme it uses that theme's own wishlist script).
- New optional settings, defaults draw as before: Tabs (outlined look, gap, cards rise in, arrow
  keys), Tab (gap), Product grid (row gap, equal rows), Product card (gap, as tall as its row), Card
  image (film strip, pictures to load, blend), title (keep two lines, leave out the brand), price
  (percentage saved, no "From", heading font), rating (score, accent stars), badge (stock kind),
  quick add (dark, large, capitals, own words, pre-orders open the page), Button (dark, dark
  outline, large, capitals, full width on a phone).
- Card products carry `comingSoon` and `preorderOn`, and a grid whose card scrubs asks the loader
  for more pictures (`pictures`); every other grid keeps its query and cache key.
- `blocksShellCss`: an imported theme that is on Blocks colour schemes gets the Blocks tokens on its
  page, and its cards' add to cart works (`StoreActionsProvider`).
- `convert-home.ts` no longer refuses a Customize draft that differs only in looked-up numbers.

## Featured carousel ("Picked for you")

- `scripts/waimers-native/convert/featured-carousel.ts`. Differs from live by 2.18 % on a computer
  and 2.12 % on a phone. Seven slides are kept; the two whose products are not in the local store
  draw nothing, as live.
- New block: `KitProduct` (one chosen product sold on any page). The product page's own blocks
  (gallery, title, price, options, buy buttons, share) work inside it. The storefront gives it the
  product through `loadProductDetail`, and the Back in stock app's form through `metadata.NotifyMe`.
- New optional settings, defaults draw as before: Carousel (arrows below with the dots), Product
  gallery (wide shape, framed with a thumbnail rail), title (section heading size, h2), price (the
  theme's own look), options (fine lines, picture swatches), Buy buttons (dark and tall; sold out
  asks to be told), Share (bare icons with Telegram).
- A sold out product takes names through the Back in stock app. The Liquid theme saved them as
  tagged customers instead.

## Hero carousel

- `scripts/waimers-native/convert/hero-carousel.ts`. Differs from live by 0.43 % on a computer and
  1.35 % on a phone. The section is mostly dark, so the pictures were compared by eye too. The
  local store has no files for the four clips, so only the grounds could be compared. The two
  slides that were off in the theme are kept, hidden.
- New block: `KitSlideNumber` ("01 / 04", read from the carousel around it).
- New optional settings, defaults draw as before: Slide (full picture or video look: clip, clip for
  phones, words' side, last block at the bottom, hidden page heading), Carousel ("On a full
  picture" controls with progress bars, fill the screen, Scroll button), Group (blur what is
  behind, keep its width), Card image (white plate), title (heading font), price (says sold out or
  pre-order).
- A clip downloads and plays only while its slide is on screen.
- `blocksShellCss`: the imported theme's reveal script moves every heading, which trapped a card
  title's link inside the title. Cards of converted sections are links all over again, and the film
  strip sits above that link so it still follows the pointer.

## Promo bento

- `scripts/waimers-native/convert/promo-bento.ts`. Differs from live by 0.00 % on a computer and on
  a phone. The local store has no files for the four clips or the collections' pictures, so the
  layout, words and shade were compared, not the pictures.
- New blocks: `KitMosaic` (tiles of different sizes that fit together) and its `KitTile` (picture or
  clip, words on a shade, one link). A Tile with no picture uses its collection's, else the first
  product's that has one. The clip plays only while the tile is on screen.
- New optional setting, default draws as before: Group (space inside on a phone).

## Featured release

- `scripts/waimers-native/convert/latest-drop.ts`. No product is chosen on live, so live draws
  nothing and neither does the block tree. With a product chosen on both sides of a throwaway copy
  it differs by 0.7 % on a computer and 2.8 % on a phone, with a deadline too (the Countdown block's
  new "Big boxes" look).
- New blocks for inside a Product: `KitProductPicture` (one big picture, the second on hover) and
  `KitProductLink` (a button to whichever product is chosen).
- New optional settings, defaults draw as before: Group (gap on a phone; the phone's space inside
  only replaces sides that have some), Text (paragraph size: larger, small capitals, bold small
  capitals; accent colour).

## Drops teaser ("Next drops")

- `scripts/waimers-native/convert/drops-teaser.ts`. Differs from live by 2.07 % on a computer and
  0.88 % on a phone. One link breaks after "v4" where live breaks before the arrow.
- The cards are fixed words in the page. The Liquid section draws them from the Roadmap entries
  ticked "Show on home page" when there are any (none locally), so on the live store the two can
  differ. No block repeats a store's own entries yet.
- New optional settings, defaults draw as before: Group (thicker left edge, a light that runs round
  the edge), Badge (status looks with a dot), Text (tight lines).

## Product orbit ("Find your perfect match")

- `scripts/waimers-native/convert/perfect-match.ts`. Differs from live by 3.91 % on a computer and
  22.67 % on a phone, all but 0.14 % and 0.00 % of it inside the product pictures: both sides pick
  products by the clock, so they never show the same six.
- New blocks: `KitOrbit` (products that go slowly round whatever is in the middle, still while one
  is pointed at and in the editor, a column on a phone), `KitOrbitItem` (a collection's in stock
  product with a picture, the first or another each day, or one chosen product) and `KitHeadline`
  (one word marked in the accent colour that rolls through other words).
- The theme picks by the second; here the products change once a day. The places of one Orbit are
  looked up together, so a product shows twice only when its collection has no other.
- In Layers a place is named by its product, else by its collection's title.

## Reviews showcase

- `scripts/waimers-native/convert/reviews-showcase.ts`. With 12 test reviews in the local store
  (since deleted) it differed from live by 3.79 % on a computer and 12.34 % on a phone. On the phone
  most of that is the shot's own scrollbar moving the edge to edge rows by 7 px; what is left is the
  two parts below and names, which live shows as saved and we shorten to "Asha P.".
- New blocks: `KitReviewers` (round initials of the latest reviewers), `KitReviewPhotos` (review
  photos in a browser window) and `KitReviewWrite` (asks which product, then opens its reviews).
  New looks: Rating "Huge" with your own words for the count, Review cards "Moving wall", Badge
  "Wide label". A Section can hide itself while it has no review cards (`needsReviews`), as the
  theme's does.
- Left out: the "verified buyers" total and the small product picture on a card, which the Reviews
  app does not hand to blocks. The app does count verified reviews (`storeReviewTotals`), so the
  total can be added later.
- `reviews-widget.tsx` opens its form for `?write_review`, for shoppers who may write one.
- On imported themes our older section stylesheet (`/api/section-styles`) also styles
  `.rs-browser`, so live shows a second shadow and a pill behind "1 / 5" that the theme does not ask
  for. The blocks follow the theme.

## Brand story ("The Glasspad Lab")

- `scripts/waimers-native/convert/brand-lab.ts`. Differs from live by 5.2 % on a computer and 5.9 %
  on a phone: everything below the heading sits one pixel higher or lower (rounding), and the soft
  text is the Charcoal scheme's grey instead of 65 to 70 % white.
- New optional settings, defaults draw as before: Section (rounded top corners), Grid (thin lines
  between, pointing at one softens the rest), Picture (set height for a logo, grey until pointed
  at), Group (centre on a phone), Heading (capital letters), Text (larger, airy).
- The theme's empty "lone fifth brand takes the whole row" rule is left out (the grid has eight).

## Logo carousel ("Brands we carry")

- `scripts/waimers-native/convert/logo-carousel.ts`. Differs from live by 1.6 % on a computer and
  under 3 % on a phone, both rows held at their start (`shot-diff.ts --motion`, new: it compares what
  a visitor with motion on sees).
- New block `KitBrandTile` (a brand's collection picture, name and link, or your own). New optional
  Marquee settings: fade into both sides, and scrolling the page speeds it up (off screen it waits).
- Fixed: the Marquee block never moved. Its keyframes add `--gap`, which nothing set, so the whole
  transform was invalid.
- For visitors who ask for less motion the brands wrap onto rows. Live cuts the row off at both
  sides there, so most brands cannot be seen.
- The theme's "Logos only" and "Press" displays are not built; the converter stops on them.

## Unboxing reveal ("Straight out of the box")

- `scripts/waimers-native/convert/drop-reveal.ts`. Differs from live by 4.3 % on a computer and
  5.9 % on a phone (about 1 px lower, names break a word earlier). Those numbers are the plain row;
  the film was compared by eye at six scroll positions.
- New blocks: `KitUnbox` (the pinned film; blocks before the box come in first, those after it last)
  and `KitUnboxBox` (the gift box, holding one Product grid). `unbox-timeline.ts` holds the timing,
  `unbox-play.ts` moves things. It plays from 47 rem wide with motion on; the editor, phones and
  reduced motion get the plain words, products and button. A link in the row that takes the keyboard
  is shown in its place.
- New optional settings: Product grid layout "One row", Card image thin line, Card price roomy,
  Heading as large as a page title.
- Fixed: in an imported theme, a product card picture that is not square stopped short of its box
  (the theme's `img { height: auto }` won).
- Differs: the heading comes in whole, not word by word. A sold-out product shows no share saved.
- Finding, not changed: our Liquid engine gives `5 | divided_by: 2` as 2.5, Shopify gives 2. With an
  even number of products live therefore has no "big one" in the row; the block does the same.
- `scripts/waimers-native/theme-files.ts` reads the theme's words, colours and settings (the box
  front uses its logo).

## Notes series ("Mouse Notes")

- `scripts/waimers-native/convert/notes-series.ts`. Differs from live by under 3 % on a computer and
  0.6 % on a phone.
- New blocks: `KitPosts` (a blog's posts as cards, newest first or by the number in a tag such as
  `notes-03`), `KitPostCard` (the one card they all wear) and `KitPostText` (series and number,
  title, excerpt, date, Read). They work for any blog, not only this series.
- A posts query can now ask for one tag (`recentVisibleArticles`, the admin's `blog.recent`), and
  card posts carry their tags. At most 12 posts come back, as before.

## Social wall ("From the community")

- `scripts/waimers-native/convert/social-wall.ts`. Differs from live by under 1 % on a computer
  (both rows held at their start) and on a phone.
- New block `KitSocialPost`: one post the merchant picked, as a picture, caption, network and link.
  Nothing is read from Instagram, X or YouTube, and nothing is made up: the five posts are the ones
  saved in the theme.
- The posts drift in a Marquee that follows the page's scroll, like the brand row. With motion turned
  off in the visitor's system the row scrolls sideways instead of being cut off.
- `BlocksSocialIcons` has a new setting, "Each icon in a round button", off by default.
- Not built, as this page does not use them (the conversion stops if a page does): the theme's grid
  layout, its arrows, its network tabs and its YouTube player.
- The post pictures are files of the imported theme (`/theme-assets/<theme>/social-post-1.jpg`), not
  of the store's Files. Deleting that theme would lose them.


## Community invite ("Join the Waimers Discord")

- `scripts/waimers-native/convert/discord-cta.ts`. Differs from live by under 1 % on a computer and
  1.5 % on a phone; what is left is the stars, which stand somewhere else on every load.
- Nothing is read from Discord. There is no member count, on live or here. The green dot on the
  mark is drawn by the theme and says nothing true about who is online; it is a switch on the Icon.
- The button takes the Discord address from the theme's social settings when it has none typed, as
  live does. It is copied at conversion, so a later change there has to be made on the button too.
- New settings, all off by default, so saved themes draw the same: `KitSection` colour over the
  picture (dark or the section's own) and small rising stars; Icon on a round plate with a dot;
  Button glow and "Open in a new tab"; Grid gap on a phone; Text sizes "Light small capitals",
  "Capitals" and "Small print", and the colour "A touch of accent". Five more icons.
- Not built: the purple light the theme paints where there is no picture (the conversion stops
  without one) and its fine film grain.
- The background picture is missing on this machine (404), so the comparison was also made with the
  same stand-in picture on both sides in the browser: picture, wash and stars sit alike.


## The whole home page against live (15 Dec)

- All sixteen shown sections are converted. Page height: 13,745 px against 13,755 on a computer,
  19,872 against 19,854 on a phone. Fifteen sections are as tall as live or within 3 px; Featured
  carousel is 11 px shorter on a computer and 16 px taller on a phone.
- A full-page picture of the phone page goes blank past about 16,384 px (a limit of the capture).
  Scrolled to, the same part draws in full.
- Requests after scrolling to the end: 176 against 268 on a computer, 185 against 220 on a phone.
- The page's own HTML is heavier, because every tab and slide is in it from the start: 2.4 MB
  against 0.5 MB, or 322 KB against 82 KB zipped. Tabbed products and Featured carousel make up
  most of the markup. Measured on the dev server, so script sizes say nothing about production.
  Worth fixing before this theme goes live: draw the tabs and slides nobody has opened later.
- In Layers, an orbit place that draws from every product now says "All products".


## Unsaved edits and `convert-home.ts`

- The script refused a draft that only the editor had written. `page-edits.ts` now leaves out
  looked-up values and a setting that was missing and is filled in with its own default. Any other
  difference still stops it, and it lists where.

Known: `PRICE` in `blocks-card-styles.ts` has variants such as `[&_.price__compare]` that never
match (Tailwind reads `__` as spaces), so Card price's Size does nothing. Left alone: fixing it
would change saved themes. All six tabs' cards are in the page (the Liquid theme fetched them when
a tab was picked), which adds about 100 KB compressed to the draft's home page.
