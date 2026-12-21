import { type SizedImage, sizedCopy } from '@commerce/blocks/sized-copy'

/** A cart line's picture is drawn at most 7.5rem wide, on screens up to three times as sharp. */
const THUMB_WIDTH = 360

/** The small copy of a line's picture for the cart, drawer and checkout, never the original. */
export function lineThumb(line: {
  imageUrl: string | null
  imageVariants?: SizedImage['variants']
}): string | null {
  if (!line.imageUrl) return null
  return sizedCopy({ url: line.imageUrl, variants: line.imageVariants }, THUMB_WIDTH)
}
