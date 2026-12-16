# Waimers native v2: header, hero, promise strip, gear panels (batches 1 and 2)

Theme: local, unpublished "Waimers native v2" (`01a27cd5-b3a9-7669-9bd1-c0b631c22f43`). Compared with
"Live copy (Zero Drift)" and www.waimers.in (looked at only). On dev, not pushed. No migration.

## What changed

- Announcement bar: as typed, with a small arrow on linked lines, fading at both ends.
- Header: a floating glass bar that narrows as the page scrolls. Menus, search and the phone drawer
  are cards in the same look. The bar keeps its height, so nothing moves under it.
- Hero: starts behind the header and fills the screen. Square arrows with the slide number bottom
  right (top right on a phone), progress bars at the foot, product bar in the other corner, round
  corners below, 8 seconds a slide. No Scroll button, as live.
- Promise strip: one card of equal cells, stacked on a phone.
- Gear panels: pictures fill the panel, white names over a shade, line on top in its own box, accent
  Shop button, light and dark. 8.75rem rows on a phone.
- Films: an imported theme's own `video { height: auto }` beat the slide's size. That was the band
  over the picture, and a film could stay off when the page was scrolled. `film-styles.ts` `fill`.
- Editor: the preview of an imported theme ignored the toolbar's Light or Dark and used the choice
  saved in that browser. It now opens in the theme's own start mode and follows the toolbar
  (`use-imported-frame-mode.ts`, message `theme-design:mode`; nothing is saved in the shop). A theme
  left on "system" keeps what its script does until the toolbar is used.

## New settings

None has a default, so a saved theme draws as before.

| Block | Setting | Prop |
| --- | --- | --- |
| Header | Floating glass bar | `float` |
| Marquee | Faded ends | `fadedEnds` |
| Cart button | Trolley icon | `trolley` |
| Text | Look: plain ticker | `tickerPlain` |
| Section | Starts behind a floating header | `behindHeader` |
| Carousel (on a full picture) | Square arrows in the corner | `corner` |
| Slide (full picture) | Fetch that picture when the slide comes up | `posterLater` |
| Slide (full picture) | Show the whole video, nothing over it | `whole` |
| Slide (full picture) | Play the video to its end before the next slide | `toEnd` |
| Group | Surface: Button | `surface: 'button'` |
| Group | Between blocks: Equal cells | `separator: 'cells'` |
| Product count | Icon on a tile | `tile` |
| Expanding panels | Big titles as typed, pictures edge to edge | `big` |

## Figures

Share of pixels that differ, pictures and videos hidden. "Before" is light mode at the start of this
work (desktop measured then, phone from batch 0).

| Part | Desktop light before | Desktop light | Desktop dark | Phone light before | Phone light | Phone dark |
| --- | --- | --- | --- | --- | --- | --- |
| Announcement | 25.75 | 6.92 | 6.92 | not measured | 2.78 | 2.78 |
| Header | not measurable | 0.14 | 0.14 | not measurable | 0.70 | 0.71 |
| Hero | 7.52 | 0.00 | 0.00 | 8 | 0.37 | 0.37 |
| Promise strip | 42.23 | 1.55 | 0.54 | 84 | 11.45 | 12.19 |
| Gear panels | 72 | 0.96 | 0.58 | 76 | 0.58 | 0.32 |

All heights match live except the promise strip on a phone, 0.25rem taller.

## Still different

- Announcement: with reduced motion live shows only its first message, ours the following ones too.
- Promise strip on a phone: 1rem above the card where live has 0.75rem, which shifts every row; that is
  the whole 11 to 12 %. Card and location glyphs are outlined, live's are filled.
- The purple edge of the first gear panel is drawn on a computer only.
- The Diwali sale slide (`video_slide_uzi1eg`) is on www but not in the local copy, so v2 has five
  slides, not six. The converter already gives it `whole` and `toEnd` at the next import.
- The header menu says "Account" when signed out where live says "Sign in".

## For later batches

- Use `surface: 'button'` for something that looks like a button inside a linked card, and
  `behindHeader` on any page whose first section is a full picture.
- The footer's two divider lines are as wide as the window with its scrollbar, so the page scrolls
  0.5rem sideways on a computer (`BlocksDivider-wm-footer-21` and `-34`). Fix in the footer batch.
- A picture or film in an imported theme's page needs `size-full!`.
- `shot-diff.ts` hides sticky parts for one section and now shows them again after it.
