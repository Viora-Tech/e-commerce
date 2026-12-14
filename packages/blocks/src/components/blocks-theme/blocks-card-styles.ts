/**
 * Class strings for the Blocks theme's product card and its child blocks
 * (`blocks-card-*.tsx`), on the theme tokens. Kept whole so Tailwind finds them (`*-styles.ts` is
 * scanned). Pure.
 */
import type { CardLayout, CardRadius, CardRatio } from './blocks-card-scope'

export const CARD_RATIO: Record<CardRatio, string> = {
  square: 'aspect-square',
  portrait: 'aspect-[4/5]',
  landscape: 'aspect-[4/3]',
  tall: 'aspect-[2/3]',
}

export const CARD_RADIUS: Record<CardRadius, string> = {
  theme: 'rounded-(--radius)',
  none: 'rounded-none',
  round: 'rounded-[calc(var(--radius)*2+0.5rem)]',
}

/** The card: one `group/card` box; its slot lays the blocks out below or over the picture. */
export const CARD_ROOT =
  'group/card relative flex min-w-0 flex-col text-(--foreground) [&_a]:no-underline'

/**
 * The slot box per layout. Below: a column, picture first. Over: the picture fills the box (any
 * `[data-card-media]` inside), a dark wash, and the other blocks sit at the bottom in white.
 */
export const CARD_SLOT: Record<CardLayout, string> = {
  below: 'relative flex min-w-0 flex-col gap-3',
  over: 'relative isolate flex min-w-0 flex-1 flex-col justify-end gap-2 overflow-hidden p-4 text-white [--foreground:#fff] [--muted-foreground:rgb(255_255_255/0.8)] [&_[data-card-media]]:absolute! [&_[data-card-media]]:inset-0 [&_[data-card-media]]:-z-10 [&_[data-card-media]]:aspect-auto! [&_[data-card-media]]:rounded-none! after:pointer-events-none after:absolute after:inset-0 after:-z-[5] after:bg-linear-to-t after:from-black/70 after:via-black/20 after:to-transparent',
}

export const MEDIA = {
  box: 'relative block w-full overflow-hidden bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  zoom: '[&_img]:transition-transform [&_img]:duration-500 [&_img]:ease-(--ease-out) group-hover/card:[&_img]:scale-[1.04]',
  second:
    'opacity-0 transition-opacity duration-300 ease-(--ease-out) group-hover/card:opacity-100 motion-reduce:transition-none',
  placeholder:
    'absolute inset-0 flex items-center justify-center text-(--muted-foreground) [&_svg]:size-12',
  dots: 'pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1 opacity-0 transition-opacity group-hover/card:opacity-100',
  dot: 'size-1.5 rounded-full bg-white/60 shadow-sm',
  dotOn: 'size-1.5 rounded-full bg-white shadow-sm',
}

export const TITLE = {
  base: 'm-0! font-(family-name:--font-body)! font-medium! leading-snug! tracking-normal! text-(--foreground) underline-offset-4 group-hover/card:underline',
  // The title is the card's link: its box stretches over the whole card (Quick add sits above).
  link: 'text-inherit after:absolute after:inset-0 after:z-[1] after:content-[""]',
  vendor: 'text-xs text-(--muted-foreground)',
  sizes: { small: 'text-sm!', medium: 'text-base!', large: 'text-lg!' },
  lines: { one: 'line-clamp-1', two: 'line-clamp-2', all: '' },
}

/** The shared Price (`.price`): price in the text colour, compare at struck through and muted. */
export const PRICE = {
  base: '[&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-2! [&_.price]:m-0! [&_.price__current]:font-(family-name:--font-body)! [&_.price__current]:font-medium! [&_.price__current]:text-(--foreground)! [&_.price__compare]:text-(--muted-foreground)! [&_.price__save]:hidden!',
  noCompare: '[&_.price__compare]:hidden!',
  sizes: {
    small: '[&_.price__current]:text-sm! [&_.price__compare]:text-xs!',
    medium: '[&_.price__current]:text-base! [&_.price__compare]:text-sm!',
    large: '[&_.price__current]:text-lg! [&_.price__compare]:text-sm!',
  },
  sample: 'flex items-baseline gap-2 font-medium',
  sampleCompare: 'text-xs text-(--muted-foreground) line-through',
}

export const RATING = {
  row: 'flex items-center gap-1.5 text-xs text-(--muted-foreground)',
  stars: 'relative inline-flex text-(--muted-foreground)/40',
  fill: 'absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--foreground)',
  star: 'size-3.5 shrink-0',
}

export const BADGE_POSITION = {
  corner: 'absolute top-2 left-2 z-[2]',
  inline: 'relative',
}

/** The shared sale badge (`.badge`) drawn as the Blocks Badge. */
export const SALE_AS_BADGE =
  '[&_.badge]:static! [&_.badge]:inline-flex! [&_.badge]:rounded-full! [&_.badge]:border-0! [&_.badge]:bg-(--primary)! [&_.badge]:px-2! [&_.badge]:py-0.5! [&_.badge]:text-xs! [&_.badge]:font-medium! [&_.badge]:text-(--primary-foreground)! [&_.badge]:shadow-none!'

export const SWATCH = {
  row: 'relative z-[2] flex flex-wrap items-center gap-1.5',
  dot: 'inline-flex shrink-0 items-center justify-center overflow-hidden border-(length:max(1px,var(--border-width))) border-solid border-(--border) bg-(--muted) text-[0.5rem] font-semibold text-(--muted-foreground) uppercase',
  sizes: { small: 'size-3.5', medium: 'size-5', large: 'size-6' },
  shapes: { circle: 'rounded-full', square: 'rounded-[calc(var(--radius)/2)]' },
  more: 'text-xs text-(--muted-foreground)',
}

export const QUICK_ADD = {
  // Above the title's stretched link, so a click adds instead of opening the product.
  wrap: 'relative z-[2]',
  fill: 'w-full',
}

export const CARD_HINT = 'text-xs text-(--muted-foreground)'
