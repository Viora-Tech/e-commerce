/**
 * SOURCE OF TRUTH KEYWORDS: hover image, second card picture, touch sizes
 * WHAT:  An imported theme's card "hover" picture (the second photo a product card fades to under
 *        the mouse) asks touch screens for its smallest width: `(hover: none) 1px` and
 *        `(pointer: coarse) 1px` go in front of its `sizes`, so a phone picks the narrowest file
 *        of its `srcset` instead of the one for its screen.
 * WHY:   A phone cannot hover, yet the lazy hover picture sits on screen (at opacity 0) and was
 *        downloaded at full phone width for nothing (owner, 22 Dec 2026). The theme's markup and
 *        layout stay exactly as they are: a `<picture>` wrapper would break selectors such as
 *        `.card__media > img`, while `sizes` only changes which file is fetched. Desktop with a
 *        mouse matches neither condition and keeps the theme's own `sizes`.
 * WHERE: `liquid-compact.ts`, on every `<img>` tag of the rendered Liquid. Our own cards do the
 *        same with `Picture`'s `hoverOnly` (no download at all there).
 */

/** Put in front of the theme's `sizes`: touch screens get the smallest candidate. */
export const TOUCH_SIZES = '(hover: none) 1px, (pointer: coarse) 1px, '

/** A class token naming a hover or second picture: `product-card__image--hover`, `img-secondary`. */
const HOVER_TOKEN = /(?:^|[-_])(?:hover|secondary)(?:$|[-_])/i

/** A double-quoted attribute in a compacted tag (`scanTag` keeps values as written). */
const attr = (tag: string, name: string) =>
  new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1] ?? null

/**
 * The `<img>` tag with touch screens sent to its smallest width when it is a hover picture with a
 * width-described `srcset` and a `sizes` list; any other tag unchanged.
 */
export function touchSizedHoverImage(tag: string): string {
  if (!/^<img\s/i.test(tag)) return tag
  const classes = attr(tag, 'class')
  if (!classes?.split(/\s+/).some((token) => HOVER_TOKEN.test(token))) return tag
  const srcset = attr(tag, 'srcset')
  const sizes = attr(tag, 'sizes')
  if (!srcset || !/\d+w\b/.test(srcset) || !sizes || /^\s*auto\b/i.test(sizes)) return tag
  if (sizes.startsWith(TOUCH_SIZES)) return tag
  return tag.replace(/(\ssizes=")/i, `$1${TOUCH_SIZES}`)
}
