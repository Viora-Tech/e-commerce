# Home page: fixed markup sent once

Follows `2026-12-18-waimers-home-under-150kb.md`, option 1. No visible change.

## Result (home page HTML, gzipped; "Waimers native v2", local preview)

| Measure | Before | After |
| --- | --- | --- |
| As the dev server sends it | 205.4 KB | 155.1 KB |
| Without the dev server's own debug rows (how the 18 Dec note got 178) | 179.2 KB | 142.8 KB |
| Also without dev-only fields on every element (nearest to production) | 170.2 KB | 138.2 KB |
| UAE market home (`/ae`), dev server | 205.5 KB | 155.3 KB |
| A collection page (its header and footer), dev server | 144.3 KB | 130.0 KB |

Production itself was not built or measured: the last two home rows are worked out from the dev page.

## How it works

- `lib/send-once.tsx` draws a section's server components, finds the largest elements with no client
  component in them, and puts `components/theme/sent-once.tsx` in their place. The HTML render
  writes the same elements; the page data carries a 12-letter digest. 37 such parts on this page.
- `lib/once-slots.ts` hands the elements from the server components to the HTML render, named by
  digest, so requests drawing the same section share one copy. Dropped after a minute unused.
- Client components and all they are given are left alone, and so is a component that calls a hook
  or throws, and form fields. `RichHtml` is drawn as the plain `div` it is.
- A client navigation or an action's refresh still carries the markup. The same digest means the
  browser leaves what it shows untouched. Going back to the page reads the markup kept from load.

## Where it is on

`renderTemplate`: the home page of every theme, and the header and footer of an **imported** theme
(v2 is one) on every page. Not the header and footer of our own themes: a not-found page is drawn
from the page data alone, and only an imported theme already reloads for what is missing there.
Never in the Customize canvas.

Other templates could use it the same way, but one that can answer not-found needs that case
looked at first.

## Checks

- `send-once.test.ts` (9, new), `liquid-slots.test.ts`, `themed-rerender.test.ts`: pass.
- Served HTML before and after, home and `/ae`: same elements apart from per-request ids.
- Chromium at 1440 and 390 wide, dark and light: every block at the same place and size; no
  hydration errors. Refresh, leaving and coming back, menu, carousel, add to cart, videos, a
  not-found page and the Customize canvas.
- Not checked: a production build, Safari and Firefox, a Hindi page (the local store has none).
