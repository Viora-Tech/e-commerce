/**
 * The Product block's own small pieces (`KitProductPicture`, `KitProductLink`): the class strings,
 * kept whole here so Tailwind finds them.
 */
export const PRODUCT_PICTURE = {
  root: 'group/pic relative w-full overflow-hidden',
  ratio: { square: 'aspect-square', portrait: 'aspect-[4/5]', wide: 'aspect-video' },
  /** A soft ground in the text colour, rounder than the theme's corners, with air round it. */
  ground:
    'rounded-[calc(var(--radius)*2)] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] p-6 md:p-10',
  box: 'relative block size-full [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-contain',
  first: 'motion-safe:[&_img]:transition-opacity motion-safe:[&_img]:duration-300',
  fades: 'group-hover/pic:[&_img]:opacity-0',
  second:
    'absolute inset-0 opacity-0 group-hover/pic:opacity-100 motion-safe:transition-opacity motion-safe:duration-300',
}
