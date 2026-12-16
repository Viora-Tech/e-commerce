/**
 * How a picture and its words (or two columns) share a row, all unset unless chosen, so a section
 * saved before them draws exactly as it did:
 * - `split`: the first block's share of the row, in per cent, on tablet and up;
 * - `pictureHeight`: the first block's picture this tall instead of its own shape;
 * - `pictureFirst`: off puts the words above the picture on a phone.
 * Kept whole here so Tailwind finds the classes (`*-styles.ts` is scanned). Pure.
 */
export type SplitProps = {
  split?: string | undefined
  pictureHeight?: string | undefined
  pictureFirst?: boolean | undefined
}

/** Shares of what the gap leaves, so 40 and 60 always fill the row. */
const SPLIT: Record<string, string> = {
  '40': 'md:[&>*:first-child]:flex-[2_1_0%]! md:[&>*:last-child]:flex-[3_1_0%]!',
  '50': 'md:[&>*:first-child]:flex-[1_1_0%]! md:[&>*:last-child]:flex-[1_1_0%]!',
  '60': 'md:[&>*:first-child]:flex-[3_1_0%]! md:[&>*:last-child]:flex-[2_1_0%]!',
}
const PICTURE =
  '[&>*:first-child_[data-slot=image]]:aspect-auto! [&>*:first-child_[data-slot=image]_img]:absolute! [&>*:first-child_[data-slot=image]_img]:inset-0! [&>*:first-child_[data-slot=image]_img]:size-full! [&>*:first-child_[data-slot=image]_img]:object-cover!'
const HEIGHT: Record<string, string> = {
  small: `${PICTURE} [&>*:first-child_[data-slot=image]]:h-[16rem]! md:[&>*:first-child_[data-slot=image]]:h-[20rem]!`,
  medium: `${PICTURE} [&>*:first-child_[data-slot=image]]:h-[20rem]! md:[&>*:first-child_[data-slot=image]]:h-[28rem]!`,
  large: `${PICTURE} [&>*:first-child_[data-slot=image]]:h-[24rem]! md:[&>*:first-child_[data-slot=image]]:h-[36rem]!`,
}

/** The classes for the flex box the picture and the words sit in; '' when nothing is chosen. */
export function splitClass(p: SplitProps): string {
  return [
    SPLIT[p.split ?? ''] ?? '',
    HEIGHT[p.pictureHeight ?? ''] ?? '',
    p.pictureFirst === false ? 'max-md:flex-col-reverse!' : '',
  ]
    .filter(Boolean)
    .join(' ')
}
