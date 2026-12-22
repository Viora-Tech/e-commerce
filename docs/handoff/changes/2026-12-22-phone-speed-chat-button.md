# Phones: smaller chat button, no hover pictures, lighter clips (22 Dec 2026)

Owner approved on 22 Dec. For every shop, storefront and `packages/blocks` only. On `dev`,
not released. No migration.

## Chat button

- Under md (48rem, was 40rem) the Inbox button is a 3rem round icon (a labelled pill shrinks to
  its icon), 0.75rem plus the safe area from the side and, at the lowest height, from the bottom
  (`--wc-chat-edge`, `PHONE_EDGE` in `apps/storefront/src/lib/launcher-lift.ts`). Desktop unchanged.
  The merchant's side and height settings still decide where it sits.
- It tucks away (scroll down, or a sticky add to cart / `[data-chat-tuck]` bar on screen) up to
  48rem now (`PHONE_QUERY` in `launcher-tuck.ts`), and still lifts above bars pinned to the
  bottom. The open chat goes full screen under 40rem as before.
- Both render paths: `components/inbox/inbox-launcher.tsx` (React) and
  `lib/plain-html/chat-launcher.ts` (plain HTML pages; sets `--wc-chat-edge` on `:root` because
  the module writes the bottom into `--wc-chat-bottom` there).
- A widget whose icon is "none" stays a text pill (3rem high): there is no icon to show.

## Hover pictures

- Our cards (`product-card.tsx`, Blocks `blocks-card-image.tsx`, zero-drift `latest-drop.tsx`):
  `Picture`'s new `hoverOnly` puts a `<source media="(hover: none), (pointer: coarse)">` with a
  1x1 inline GIF first, so touch screens download nothing for the second picture. Latest drop's
  hover swap is now mouse only (a tap used to fade the first picture over the empty one).
- Imported Liquid themes: `lib/liquid-hover-image.ts`, run from `compactThemeHtml` on every
  `<img>`, puts `(hover: none) 1px, (pointer: coarse) 1px,` in front of `sizes` on pictures whose
  class has a `hover` or `secondary` part (`product-card__image--hover`). Phones fetch the
  smallest file of the `srcset`; markup and layout unchanged. Cached sections pick it up when
  their cache entry renews. Waimers' home page: its 4 hover pictures go from about 42 KB (640w)
  to 19 KB (320w) on a 375px phone; a 24-card collection page saves roughly 130 to 150 KB.

## Clips

- New part `InViewVideo` (`components/in-view-video.tsx`, family `parts/kit-carousel.ts`):
  `preload="none"` with a poster (metadata without one), plays muted only while a quarter is on
  screen, pauses off screen. Used by the Kit video (not when it is the page's priority hero),
  zero-drift promo tiles, the Video section and the custom Video element.
- `BlocksSlideVideo` and `InViewVideo` keep the still under reduced motion, Data Saver and 2G
  (`video-play.ts`).
- Heroes (`blocks-hero-backdrop`, `video-hero`, first hero slide) keep native autoplay.
  `hero-slide-view.tsx` still autoplays later slides too: it is not a client file, so it cannot
  use the part directly; left for the hero carousel to play the active slide.

## Left as an option (not built): smaller phone copies of the Waimers bento clips

Waimers' home page phone clips are the four Mosaic `mobileVideo` files, 26.5 MB together
(micebento 6.9 MB, keyboard 5.7 MB, mousepad 8.0 MB, accessories 5.4 MB), more than the desktop
ones (13 MB). None has a `.small.mp4` copy. The worker already makes copies
(`packages/core/src/media/compact-video.ts`, `apps/worker/src/video-ffmpeg.ts`):

- the two 1200x480 ones are skipped as "lean" (1.46 Mbps is under the 2.5 Mbps landscape bar);
- the two 192x480 portrait ones should have been encoded (1.4 Mbps on a tiny frame) but have no
  copy: probably never processed or marked failed (check `media.compact_size` for them).

Trial encodes here with the worker's own settings (720 wide max, CRF 28, 1 Mbps cap, no audio):
416 + 812 + 1,029 + 390 KB = about 2.6 MB instead of 26.5 MB (the worker keeps audio at 96k,
about +1.6 MB). Options:

1. Run the existing copy job again for those four files (`bun run media:videos --force` for the
   store) after changing the lean rule to also look at bits per pixel, so a high bitrate on a
   small frame is encoded. Small code change in core plus a job on live media: owner's OK.
2. Ask for a dedicated phone copy for every `mobileVideo` (new rendition column and worker
   output): bigger, not needed if 1 works.
3. Merchant side: shorter loops (they run 28 to 41 seconds).
