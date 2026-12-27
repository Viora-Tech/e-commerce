# Year recap: new Waimers look (28 Dec 2026)

Branch `feat/recap-redesign` (from `origin/dev`). Only the look of the storefront Year recap
changed; the slides, facts and rules (`packages/core/src/recap/story.ts`) are untouched.

Design: Figma `YmMNC5JOimqg61sI0eFI5a`, page "Year recap 2026", sections 7, 7b, 7c, 7d and 7e.

## What changed

- **Theme** (`apps/storefront/src/app/-r/recap.css`): ink `#0B0A0F`, violet `#7B2CF5`, light violet
  `#A26BFF`, muted `#A7A3B3`, one cyan accent `#3BE8D0`, keycap colours. The gold and plum tokens
  and the soft glows are gone.
- **Fonts** (`lib/recap-fonts.ts`): Archivo 900 italic for headings and numbers, Chakra Petch
  600/700 for spaced caps labels, Geist for body text (`next/font/google`, recap page only).
- **New parts**: `recap-keycap` (stat on a keyboard key: gradient face, 1px edge, dark base
  0.375rem below), `recap-band` (the slanted violet band, the logo's cut), `recap-month-keys`
  (orders per month as columns of keys, busiest month cyan) and `recap-hour-ring` (24 hour keys
  in a ring, the most-used hour cyan).
- **Frame and player**: plain ink background. On a phone the eyebrow and headline sit at the top,
  the hero runs edge to edge in the middle, and the tiles sit at the bottom. On a computer the
  words are on the left and the hero on the right. Thin progress bars, the logo top left, SHARE
  and ✕ top right. On a computer there are slanted ← → keys and the line "Arrow keys or click to
  move".
- **Slides**: each slide follows its Figma frame (intro, orders, product, brand, saved, hour,
  since, rank, thanks, plus pick and club for one-order customers). Buttons are slanted (white
  "Start" / "Shop now", dark "Share"). The gift is a violet card with stripes, a dark code box
  and a white Copy button.
- **Share card** (`share-card.tsx` + `share-card-keycap.tsx` + `share-card-tags.tsx`): dark left
  side and a striped violet panel with the photo on the right. The story card shows the
  name/year line, the big order count, "ORDERS. 9 PIECES OF GEAR.", a TOP % keycap, the badges and
  the footer "See yours at <host>/recap". The square card shows TOP % (or the orders) with
  `<host>/recap`. The card route now sends `site` (the shop's host + `/recap`). Never money, as
  before.
- **Share sheet and ended page**: restyled in the new colours. The share buttons are slanted and
  stacked.
- **Copy** (`data/recap.ts`, Hindi in `data/hi/recap.ts`): new words for the new labels ("Your 2026
  pick", "Arjun, you chose well.", "You were not alone", keycap labels, "Arrow keys or click to
  move", card lines).

## Not changed

- The **recap email** (`packages/notifications`, composer `yearRecap`) still uses the shared
  email blocks. The Figma email shows real numbers (orders, brand, hour) and the code. The
  email's data (`TemplateData.recap`) has none of them, so matching it needs new data fields and a
  dark hero block. That is a separate change to agree first.
- The Figma one-order frames show "At your door in 2 days" as its own slide. `story.ts` gives
  three slides (pick, club, thanks), so the delivery days show as a keycap on the pick slide.
- The product slide has two keycaps (Bought, First one). The third Figma keycap ("2d delivered")
  has no data on that slide.

## Check on localhost

Open a recap preview from the admin (Year recap → Open full preview). Look at a phone width and
at 1440 wide.
