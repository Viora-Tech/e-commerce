/**
 * Class strings for the Blocks theme's product card and its child blocks
 * (`blocks-card-*.tsx`), on the theme tokens. Kept whole so Tailwind finds them (`*-styles.ts` is
 * scanned). Pure.
 *
 * `String.raw` and `\_`: Tailwind reads a bare `_` in a selector as a space, so a class named
 * `price__current` must be written `price\_\_current` in the source.
 */
import type { CardLayout, CardRadius, CardRatio } from './blocks-card-scope'
import { GROUP_GLOW, SURFACE } from './blocks-look-styles'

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

/**
 * A card as tall as its neighbours in the row: it fills its grid cell and its last block sits at
 * the bottom, so prices and buttons line up. `!important`: the base reset (`* { margin: 0 }`) is
 * outside Tailwind's layers.
 */
export const CARD_EVEN = { root: 'flex-1', slot: 'flex-1 [&>*:last-child]:mt-auto!' }

/**
 * A card in a box of its own: the theme's card surface round everything, the picture edge to edge
 * on a deeper ground with a light of the accent in it, dark chips on the picture, and the words on
 * the box's own padding. Each card block reads `boxed` from the card around it.
 *
 * With a mouse the Quick add button waits out of sight and slides up over the foot of the picture
 * (the box is a size container, so `100cqw` is the picture's height); a finger finds it at the foot
 * of the card. `!` where the block's usual look or an imported theme's page sets the same thing.
 */
export const BOXED = {
  root: `${SURFACE.card} overflow-hidden [container-type:inline-size] hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)] motion-safe:transition-[border-color,translate] motion-safe:duration-200 motion-safe:hover:-translate-y-1`,
  slot: 'gap-0! [&>[data-slot=group]]:px-4! [&>[data-slot=group]]:pt-3.5! [&>[data-slot=group]]:pb-4! max-md:[&>[data-slot=group]]:px-3! max-md:[&>[data-slot=group]]:pt-2.5! max-md:[&>[data-slot=group]]:pb-3!',
  media: `rounded-none! bg-[color-mix(in_srgb,var(--foreground)_6%,var(--muted))]! ${GROUP_GLOW.top}`,
  badge:
    'flex top-3! left-3! max-md:top-1.5! max-md:left-1.5! [&>span]:h-6! max-md:[&>span]:h-5! [&>span]:rounded-lg! [&>span]:border! [&>span]:border-solid! [&>span]:border-white/14! [&>span]:bg-[rgb(10_10_10/0.62)]! [&>span]:px-2! max-md:[&>span]:px-1.5! [&>span]:text-[0.6875rem]! max-md:[&>span]:text-[0.625rem]! [&>span]:leading-normal! [&>span]:font-semibold! [&>span]:tracking-normal! [&>span]:text-white! [&>span]:normal-case! [&>span]:shadow-none! [&>span]:backdrop-blur-sm',
  heart:
    'size-9 max-md:size-11 rounded-[calc(var(--radius)*0.85)]! border! border-solid! border-white/14! bg-[rgb(10_10_10/0.55)]! text-white! backdrop-blur-sm motion-safe:hover:scale-108',
  title:
    'text-[0.9375rem]! leading-[1.35]! font-semibold! tracking-[-0.01em]! motion-safe:transition-colors group-hover/card:text-(--primary) max-md:text-[0.8125rem]!',
  price:
    'pt-1 [&_.price.price>:first-child]:text-[1.0625rem]! max-md:[&_.price.price>:first-child]:text-[0.9375rem]! [&_.price.price>:first-child]:font-bold! [&_.price.price>:first-child]:tracking-[-0.01em]!',
  add: 'z-[3]! px-4 pb-4 max-md:px-3 max-md:pb-3 [@media(hover:hover)_and_(min-width:64rem)]:absolute [@media(hover:hover)_and_(min-width:64rem)]:inset-x-3 [@media(hover:hover)_and_(min-width:64rem)]:top-[calc(100cqw-3.5rem)] [@media(hover:hover)_and_(min-width:64rem)]:translate-y-2 [@media(hover:hover)_and_(min-width:64rem)]:p-0 [@media(hover:hover)_and_(min-width:64rem)]:opacity-0 group-hover/card:translate-y-0! group-hover/card:opacity-100! group-focus-within/card:translate-y-0! group-focus-within/card:opacity-100! motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-(--ease-out)',
  button:
    'h-11! border! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! px-4! text-sm! font-semibold! text-(--foreground)! max-md:px-2! max-md:text-[0.8125rem]! hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)! [@media(hover:hover)_and_(min-width:64rem)]:border-transparent! [@media(hover:hover)_and_(min-width:64rem)]:bg-(--button,var(--primary))! [@media(hover:hover)_and_(min-width:64rem)]:text-(--button-foreground,var(--primary-foreground))! [@media(hover:hover)_and_(min-width:64rem)]:hover:bg-[color-mix(in_oklab,var(--button,var(--primary))_88%,white)]! [@media(hover:hover)_and_(min-width:64rem)]:hover:text-(--button-foreground,var(--primary-foreground))!',
  /** The picture dots, clear of the button that slides up under them. */
  pill: '[@media(hover:hover)_and_(min-width:64rem)]:bottom-16!',
}

/**
 * Photos shot on white, blended into the card's own panel (an imported theme's card colour when
 * it has one): white times the panel is the panel, so only the product shows.
 */
export const MEDIA_BLEND =
  'bg-(--color-card-media,var(--muted))! [&_img]:size-full! [&_img]:max-w-none! [&_img]:[mix-blend-mode:var(--card-media-blend,multiply)]'

/** A thumbnail: the whole picture, small, on white. */
export const MEDIA_PLATE =
  'size-11! shrink-0 rounded-xl! bg-white! md:size-13! in-data-film-corner:size-14! md:in-data-film-corner:size-14! [&_img]:object-contain!'

/** The film strip: pictures side by side, a whole one per step, and dots on a dark pill. */
export const STRIP = {
  frame:
    'absolute inset-0 transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
  pill: 'pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[rgb(17_17_19/0.72)] px-2.5 py-[0.4375rem]',
  dot: 'h-[0.4375rem] w-[0.4375rem] rounded-full bg-white/40 transition-[width,background-color] duration-200',
  dotOn: 'h-[0.4375rem] w-5 rounded-full bg-white transition-[width,background-color] duration-200',
}

export const MEDIA = {
  // `size-full!`: an imported theme's own `img { height: auto }` left pictures that are not square
  // short of their box.
  box: 'relative block w-full overflow-hidden bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full! [&_img]:object-cover',
  line: 'border-[length:var(--border-width,0.0625rem)]! border-solid border-(--border)! bg-(--background)!',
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
  base: 'm-0! font-(family-name:--font-body)! text-(--foreground)',
  type: 'font-medium! leading-snug! tracking-normal! underline-offset-4 group-hover/card:underline',
  // The title is the card's link: its box stretches over the whole card (Quick add sits above).
  link: 'text-inherit after:absolute after:inset-0 after:z-[1] after:content-[""]',
  linkAiry: 'tracking-[0.01em]!',
  headingFont: 'font-(family-name:--font-heading)! font-semibold!',
  vendor: 'text-xs text-(--muted-foreground)',
  sizes: { small: 'text-sm!', medium: 'text-base!', large: 'text-lg!' },
  // Room for two lines whether or not the second is used, so the rows under it line up.
  reserve: 'min-h-[2.7em]',
  lines: { one: 'line-clamp-1!', two: 'line-clamp-2!', all: '' },
}

/** The shared Price (`.price`): price in the text colour, compare at struck through and muted. */
export const PRICE = {
  base: String.raw`[&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-2! [&_.price]:m-0! [&_.price\_\_current]:font-(family-name:--font-body)! [&_.price\_\_current]:font-medium! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-(--muted-foreground)! [&_.price\_\_save]:hidden!`,
  noCompare: String.raw`[&_.price\_\_compare]:hidden!`,
  status: 'text-xs text-(--muted-foreground)',
  statusRow:
    'flex items-baseline gap-1 [&_.price>:first-child]:text-xs! [&_.price>:first-child]:font-normal! [&_.price>:first-child]:text-(--muted-foreground)!',
  // By place: one more step than the names in `base` and `sizes`, so these win over them.
  headingFont:
    '[&_.price>:first-child]:font-(family-name:--font-heading)! [&_.price--on-sale>:first-child]:font-semibold!',
  // One line always: price, compare at (left out on a phone) and the share saved on a tint.
  saving:
    '[&_.price]:flex-nowrap! [&_.price]:items-center! [&_.price]:gap-x-1.5! md:[&_.price]:gap-x-2! [&_.price]:overflow-hidden! [&_.price>:first-child]:whitespace-nowrap! [&_.price>:first-child]:text-sm! [&_.price>:first-child]:leading-normal! md:[&_.price>:first-child]:text-[0.9375rem]! [&_.price>:nth-child(2)]:whitespace-nowrap! [&_.price>:nth-child(2)]:text-[0.8125rem]! max-md:[&_.price>:nth-child(2)]:hidden! [&_.price>.badge]:m-0! [&_.price>.badge]:inline-flex! [&_.price>.badge]:h-5! [&_.price>.badge]:items-center! [&_.price>.badge]:rounded-full! [&_.price>.badge]:border-0! [&_.price>.badge]:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]! [&_.price>.badge]:px-1! md:[&_.price>.badge]:px-1.5! [&_.price>.badge]:py-0! [&_.price>.badge]:font-(family-name:--font-heading)! [&_.price>.badge]:text-[0.625rem]! md:[&_.price>.badge]:text-[0.6875rem]! [&_.price>.badge]:font-semibold! [&_.price>.badge]:whitespace-nowrap! [&_.price>.badge]:text-(--primary)!',
  // Longer selectors than `saving`, so they win whatever order Tailwind writes them in.
  roomy:
    '[&_.price.price]:flex-wrap! [&_.price.price]:gap-2! [&_.price.price>:first-child]:text-base! [&_.price.price>:nth-child(2)]:inline! [&_.price.price>:nth-child(2)]:text-sm! [&_.price.price>.badge.badge]:ml-1! [&_.price.price>.badge.badge]:h-6! [&_.price.price>.badge.badge]:px-2! [&_.price.price>.badge.badge]:text-xs!',
  sizes: {
    small: String.raw`[&_.price\_\_current]:text-sm! [&_.price\_\_compare]:text-xs!`,
    medium: String.raw`[&_.price\_\_current]:text-base! [&_.price\_\_compare]:text-sm!`,
    large: String.raw`[&_.price\_\_current]:text-lg! [&_.price\_\_compare]:text-sm!`,
  },
  sample: 'flex items-baseline gap-2 font-medium',
  sampleCompare: 'text-xs text-(--muted-foreground) line-through',
}

export const RATING = {
  row: 'flex items-center gap-1.5 text-xs text-(--muted-foreground)',
  stars: 'relative inline-flex text-(--muted-foreground)/40',
  fill: 'absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--foreground)',
  accentFill: 'absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--primary)',
  value: 'text-sm font-medium text-(--foreground)',
  star: 'size-3.5 shrink-0',
}

/** A stock badge on its own ground, so it reads on a light or a dark photo: one look per state. */
export const PLATE = {
  position: 'absolute top-3 left-3 z-[2]',
  base: 'inline-flex h-6 items-center rounded-full px-2 font-(family-name:--font-heading) text-xs uppercase',
  soldOut:
    'bg-white/95 font-normal tracking-[0.01em] text-[#6b6b6e] shadow-[inset_0_0_0_1px_rgb(31_31_33/0.1)]',
  preorder:
    'gap-1.5 bg-[rgb(17_17_19/0.78)] font-semibold tracking-[0.04em] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]',
  low: 'bg-(--primary) font-semibold tracking-[0.01em] text-(--background) shadow-[0_1px_6px_rgb(31_31_33/0.22)]',
  soon: 'bg-(--primary) font-semibold tracking-[0.01em] text-(--background)',
  dot: 'size-1.5 rounded-full bg-[#a78bfa]',
}

/** The heart in the picture's corner. It fills once saved (`aria-pressed`). */
export const WISHLIST =
  'group/heart absolute! top-2 right-2 z-[3] grid cursor-pointer place-items-center p-0! transition-transform duration-200 active:scale-90'
export const HEART = 'size-8 rounded-full! border-0! bg-white/90! text-[#1f1f21]!'

export const BADGE_POSITION = {
  corner: 'absolute top-2 left-2 z-[2]',
  inline: 'relative',
}

/** The shared sale badge (`.badge`) drawn as the Blocks Badge. */
export const SALE_AS_BADGE =
  '[&_.badge]:static! [&_.badge]:inline-flex! [&_.badge]:rounded-full! [&_.badge]:border-0! [&_.badge]:bg-(--primary)! [&_.badge]:px-2! [&_.badge]:py-0.5! [&_.badge]:text-xs! [&_.badge]:font-medium! [&_.badge]:text-(--primary-foreground)! [&_.badge]:shadow-none!'

export const SWATCH = {
  row: 'relative z-[2] flex flex-wrap items-center gap-1.5',
  dot: 'inline-flex shrink-0 items-center justify-center overflow-hidden border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--muted) text-[0.5rem] font-semibold text-(--muted-foreground) uppercase',
  sizes: { small: 'size-3.5', medium: 'size-5', large: 'size-6' },
  shapes: { circle: 'rounded-full', square: 'rounded-[calc(var(--radius)/2)]' },
  more: 'text-xs text-(--muted-foreground)',
}

export const QUICK_ADD = {
  // The shopper's own words for the button; the dark look inverts under the pointer.
  dark: 'border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-(--background)! hover:text-(--foreground)!',
  tall: 'h-12! px-4! text-xs!',
  caps: 'font-(family-name:--font-heading)! uppercase! tracking-[0.01em]!',
  // Above the title's stretched link, so a click adds instead of opening the product.
  wrap: 'relative z-[2]',
  fill: 'w-full',
}

export const CARD_HINT = 'text-xs text-(--muted-foreground)'
