# Year recap: calm data look (28 Dec 2026)

Branch `feat/recap-redesign` (from `origin/dev`). The storefront Year recap was first restyled to
the slanted keycap look (Figma section 7, commit 62ed7663a). The owner then picked the calmer
style, and this change replaces that look with it. The player, share sheet, routes and
accessibility work stay.

Design: Figma `YmMNC5JOimqg61sI0eFI5a`, page "Year recap 2026", section "8 · Calm data style"
(node 1479:1173): phone frames 01–11 and desktop D1/D2.

## What changed

- **Theme** (`apps/storefront/src/app/-r/recap.css`): background `#0C0B10`, body `#C9C6D1`, muted
  `#8E8A99`, lines `#2A2733`, light bars `#E6E3EC`, panel `#16141C`. One accent, Waimers violet
  `#7B2CF5` / `#A26BFF`, only for "you" or the key item. No cyan, slants, keycaps, Archivo or
  Chakra.
- **Font** (`lib/recap-fonts.ts`): Geist only (400/500/600). Headings are white Geist SemiBold
  with tight letter spacing, one big sentence per slide (`lib/recap-classes.ts`).
- **Player** (`recap-player.tsx` + `recap-player-top.tsx` + `recap-player-footer.tsx`):
  - 2px progress bars: seen slides white, the current one filling violet.
  - Logo top left; speaker toggle and ✕ top right.
  - Footer on every size: ‹ Back, the chapter name and a white Next › pill.
  - Taps, swipes, ← →, Space and the share sheet work as before. M turns sound on or off.
- **Sound** (`recap-sound-button.tsx`, `lib/recap-sound.ts`):
  - The speaker is muted by default, remembered in localStorage (`recap-sound`), with
    `aria-pressed`.
  - No audio plays yet. Put the track's address in `RECAP_SOUND_URL` (now `null`).
- **Data pictures** (inline SVG/divs, no chart library):
  - day ring (`recap-day-ring`)
  - month bars, busiest month violet (`recap-month-bars`)
  - rank, 60 bars with one tall violet "you" (`recap-rank-bars`)
  - hour ring, 24 × 5 segments (`recap-hour-ring`)
  - brand blocks, one per item (`recap-brand-blocks`)
  - since dots, one per month (`slide-since-dots`)
  - club dot grid with a violet "you" (`recap-dot-grid`)
- **Product photo**: only on Your pick, on a soft violet glow (`recap-glow`, `recap-photo`).
- **Layout** (`recap-slide-frame.tsx`): on a phone, words at the top, the picture in the middle,
  then stats or buttons. On a computer, the words are on the left and the picture on the right.
  The hour slide puts the ring first on a phone, as in the frame.
- **Shopper type**: the hour slide is now "You are a Night Owl." The type comes from the fixed
  rules in core `hourBucket`. Words for Early Riser, Day Shopper, Evening Player and Night Owl are
  in `data/recap.ts` and the Hindi overlay. "How you earned it" counts the orders in that time
  range.
- **Thanks**:
  - Gift card on a dark panel, with the code in a dashed box and a violet Copy.
  - Full-width white Shop now and dark Share my year.
  - "See you in 2027."
- **Share sheet** (`recap-share-sheet.tsx` + `recap-stat-picker.tsx`):
  - Card preview, and the Story/Square and first-name switches as before.
  - "Pick what goes on your card · n of 3" toggle grid.
  - Instagram (system share with the picture, else download), WhatsApp (`wa.me` with text and
    the shop's `/recap` link) and Download.
  - "Copy link · host/recap".
- **Share card** (`share-card.tsx`, card route):
  - Shop name and host at the top.
  - The ring of order days with the order count in the middle.
  - "Arjun's 2026", the shopper type in violet, and the 3 chosen stats.
  - The route reads `stats=rank,brand,hour` (checked against `lib/recap-share-stats.ts`, at most
    3, the first 3 by default).
  - The font is Geist from `packages/invoices/fonts/geist`. The product photo is no longer on the
    card (`cardPhoto` is removed).
  - Never money.
- **Removed parts**: `recap-keycap`, `recap-band`, `recap-month-keys`, `recap-eyebrow`,
  `share-card-keycap`, `share-card-tags`.

## Data choices

- **Day ring**: there is no visit data, so the ring marks order days only. It has one grey mark
  per day and long violet marks on order days. Core now adds `orderDays` (days of the year in
  store time) and `daysInYear` to the intro slide, with a core test. A one-order share card rings
  its one order day (`cardOrderDays`).
- **Brand blocks**: core adds `brandUnits` (top 4 brands with their item counts) to the brand
  slide, with a core test.
- **Saved**: the facts only hold a discount per order, not per item or full prices. So the slide
  shows one total line for discount codes, not the paid-vs-full-price lines per item.
- **Club**: "shoppers who bought the same product" is not computed. The line uses the brand's
  shoppers, else the orders to the city, else the shop's new shoppers. The picture is a dot grid
  with a violet "you", not a real count of dots.
- **Rank bars** are an illustration: the "you" bar sits at the customer's top-% step.
- **Spend** (₹38.4k in the frames) is not shown anywhere: it is not in the story and never goes on
  cards.

## Not matched

- The slide order follows `story.ts` (intro, orders, product, brand, saved, hour, since, rank,
  thanks), not the Figma row order.
- The intro text says "every mark is a day of your year", not "a day you visited".
- The recap email is unchanged (see the earlier note: it needs new data fields first).

## Check on localhost

Open a recap preview from the admin (Year recap → Open full preview). Look at a phone width and
at 1440 wide. Open Share my year on the last slide.

## Music

- Track: a 90-second loop of "Driving at night" by Joackkenny (Pixabay Content License: free for
  commercial use, no credit needed), cut from 0:20 with a 2 s fade in and 4 s fade out, 128 kbps,
  1.4 MB, at `apps/storefront/public/recap/recap-music.mp3`. Source:
  https://pixabay.com/music/synthwave-driving-at-night-650951/
- On by default (owner's choice): it starts on the shopper's first tap or key press (normally
  Start), since browsers block sound before that. The speaker button or M turns it off, and that
  choice is remembered. It pauses when the page is hidden.
