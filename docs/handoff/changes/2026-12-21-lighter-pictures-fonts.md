# Lighter pictures, video and fonts (21 Dec 2026)

Storefront pages download less; nothing should look different. No migration, no theme file or
saved setting changes, tracking untouched.

- **Hero video** (`apps/storefront/src/lib/liquid-video-stop.ts`, in the theme shim): the Waimers
  hero stops its clips with `preload = 'none'; load()`. On a video with `autoplay` that started the
  download again, unseen. The shim now stops it for real.
- **Japanese, Chinese, Korean fallback font** (`liquid-script-fonts.ts`, `liquid-defer.ts`): product
  names in the menu use a few Japanese characters, so every page took Google's whole list (90 KB).
  The page now asks for its own characters (`&text=`). Characters added later are asked for as they
  come; past 150 the whole family loads, as before.
- **Liquid themes** (`packages/core/src/theme-import/filter-values.ts`, `settings-values.ts`):
  `image_url` without a size gives the WebP copy at the original's own width; a video's poster gets
  its copies.
- **Blocks and Kit themes**: panels, backdrops, slides, image and group elements, blog and
  collection pictures draw `<Picture>` (AVIF, WebP, `sizes`) instead of the original file. Review
  photos carry a `srcset`. Video posters and cart, drawer and checkout thumbnails take one small
  copy (`packages/blocks/src/sized-copy.ts`, `apps/storefront/src/lib/line-thumb.ts`).

Only copies that exist are linked. A picture without copies is drawn as before.

Fixed before the release: a `fill` Picture directly inside a flex or grid parent added one gap for each
`<source>` (64 px above an article's picture). `picture > source { display: none }` in `base.css`.
