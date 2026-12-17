/**
 * Class strings for the Blocks theme's store pieces (Badge, Product card, product grid): shadcn's
 * Badge and Card on the theme tokens. The shared Price and sale badge components carry the older
 * themes' classes (`.price`, `.badge`), styled outside Tailwind's layers, so the overrides here are
 * `!important` (as `BUTTON` is). Kept whole so Tailwind finds them (`*-styles.ts` is scanned). Pure.
 */

/** shadcn's Badge variants. */
export const BADGE = {
  base: 'inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-full border-(length:--border-width) border-solid px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  default: 'border-transparent bg-(--primary) text-(--primary-foreground)',
  secondary: 'border-transparent bg-(--muted) text-(--foreground)',
  outline: 'border-(--border) bg-transparent text-(--foreground)',
  /** A roomy label in spaced capitals on a tint of the accent, over a heading. */
  pill: 'border-0! bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] px-3.5! py-1.5! leading-normal! font-bold! tracking-[0.12em] text-(--primary) uppercase max-md:whitespace-normal',
}

/** A Badge that tells a state ("Shipping now"): a dot and small capitals on a tint. */
export const STATUS_BADGE = {
  base: 'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-(family-name:--font-heading) text-[0.6875rem] leading-normal font-semibold tracking-[0.08em] whitespace-nowrap uppercase',
  dot: 'size-1.5 shrink-0 rounded-full bg-current',
  tone: {
    neutral: 'bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-(--muted-foreground)',
    success:
      'bg-[color-mix(in_srgb,var(--color-success,#1f9254)_14%,transparent)] text-(--color-success,#1f9254)',
    accent: 'bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-(--primary)',
  },
}

/** The card's picture box per ratio. */
export const CARD_RATIO = {
  square: 'aspect-square',
  portrait: 'aspect-[4/5]',
  landscape: 'aspect-[4/3]',
  tall: 'aspect-[2/3]',
}

export const CARD = {
  root: 'group/card flex min-w-0 flex-col gap-3 text-(--foreground) no-underline',
  media:
    'relative w-full overflow-hidden rounded-(--radius) bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover [&_img]:transition-transform [&_img]:duration-500 group-hover/card:[&_img]:scale-[1.03]',
  placeholder:
    'absolute inset-0 flex items-center justify-center text-(--muted-foreground) [&_svg]:size-12',
  badges: 'absolute top-2 left-2 z-[1] flex flex-col gap-1',
  // The shared sale badge (`.badge`) as the default Badge, in the corner box above.
  sale: '[&_.badge]:static! [&_.badge]:inline-flex! [&_.badge]:rounded-full! [&_.badge]:border-0! [&_.badge]:bg-(--primary)! [&_.badge]:px-2! [&_.badge]:py-0.5! [&_.badge]:text-xs! [&_.badge]:font-medium! [&_.badge]:text-(--primary-foreground)! [&_.badge]:shadow-none!',
  body: 'flex min-w-0 flex-col gap-1',
  vendor: 'text-xs text-(--muted-foreground)',
  title:
    'line-clamp-2 text-sm font-medium text-(--foreground) group-hover/card:underline underline-offset-4',
  // The shared Price (`.price`): price in the text colour, MRP struck through and muted.
  price: String.raw`[&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-2! [&_.price\_\_current]:font-(family-name:--font-body)! [&_.price\_\_current]:text-sm! [&_.price\_\_current]:font-medium! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-xs! [&_.price\_\_compare]:text-(--muted-foreground)! [&_.price\_\_save]:hidden!`,
  placeholderPrice: 'text-sm font-medium text-(--muted-foreground)',
}

/** Columns on a computer and a tablet; the phone count comes from `GRID_PHONE`. */
export const GRID_COLUMNS: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-3 lg:grid-cols-4',
  5: 'md:grid-cols-3 lg:grid-cols-5',
  6: 'md:grid-cols-4 lg:grid-cols-6',
}
/** A tablet's own count, over the one above. */
export const GRID_TABLET: Record<number, string> = {
  1: ' md:max-lg:grid-cols-1!',
  2: ' md:max-lg:grid-cols-2!',
  3: ' md:max-lg:grid-cols-3!',
}
/** More columns on a very wide screen (100rem and up). */
export const GRID_WIDE: Record<number, string> = {
  4: 'min-[100rem]:grid-cols-4',
  5: 'min-[100rem]:grid-cols-5',
  6: 'min-[100rem]:grid-cols-6',
}
/** Hairlines between the cells: every cell draws its top and left one, the outer ones cut off. */
export const GRID_LINES =
  '-mt-px! -ml-px! w-[calc(100%_+_1px)]! [&>*]:border-(--border)! [&>*]:[border-style:solid]! [&>*]:[border-width:0.0625rem_0_0_0.0625rem]!'
/** The same on a phone with its columns apart: only the lines between the rows are left. */
export const GRID_LINES_PHONE =
  'max-md:ml-0! max-md:w-full! max-md:gap-x-(--grid-phone-gap)! max-md:[&>*]:border-l-0!'
/** The pointed-at cell stays clear while the others go soft. */
export const GRID_DIM =
  'hover:[&>*:not(:hover)]:opacity-45 hover:[&>*:not(:hover)]:blur-[0.125rem] motion-safe:[&>*]:transition-[filter,opacity] motion-safe:[&>*]:duration-350'
export const GRID_PHONE: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2' }

/**
 * A grid that becomes one sideways row on a phone, the same card width as `CAROUSEL`'s. No
 * scrollbar: a phone has none, and a narrow desktop window (the editor's canvas) drew one.
 */
export const GRID_PHONE_CAROUSEL =
  'max-md:flex max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:pb-2 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0 max-md:[&>*]:basis-[70%] max-md:[&>*]:snap-start'

/** A carousel: one row that scrolls sideways and snaps, cards a set share of the width. */
export const CAROUSEL = {
  track:
    'flex snap-x snap-mandatory gap-(--grid-gap) overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:thin]',
  item: 'shrink-0 snap-start',
}
/** Every card in one row, sharing its width (180 to 320 px each); it scrolls when they do not fit. */
export const PRODUCT_ROW = {
  track:
    'flex snap-x snap-mandatory gap-(--grid-gap) overflow-x-auto overscroll-x-contain pb-4! [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]',
  item: 'max-w-80 min-w-[11.25rem] flex-[1_0_11.25rem] snap-start',
}
export const CAROUSEL_ITEM: Record<number, string> = {
  2: 'basis-[80%] md:basis-[calc((100%-var(--grid-gap))/2)]',
  3: 'basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)]',
  4: 'basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)] lg:basis-[calc((100%-3*var(--grid-gap))/4)]',
  5: 'basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)] lg:basis-[calc((100%-4*var(--grid-gap))/5)]',
  6: 'basis-[60%] md:basis-[calc((100%-3*var(--grid-gap))/4)] lg:basis-[calc((100%-5*var(--grid-gap))/6)]',
}

/** The collection card: the picture with the title under it, or over it on a dark wash. */
export const COLLECTION_CARD = {
  root: 'group/card flex min-w-0 flex-col gap-3 text-(--foreground) no-underline',
  overlayRoot: 'group/card relative block min-w-0 overflow-hidden rounded-(--radius) no-underline',
  wash: 'pointer-events-none absolute inset-0 bg-linear-to-t from-black/60 via-black/10 to-transparent',
  overlayText: 'absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-4 text-white',
  title: 'text-base font-medium group-hover/card:underline underline-offset-4',
  count: 'text-xs opacity-75',
}

/** The Image block's box per ratio; `auto` keeps the picture's own shape. */
export const IMAGE_RATIO = {
  auto: '',
  square: 'aspect-square',
  portrait: 'aspect-[4/5]',
  landscape: 'aspect-[4/3]',
  wide: 'aspect-video',
  fill: 'h-full min-h-[12rem] self-stretch',
  /** As tall as its column and never short, with a panel's corners and hairline. */
  panel:
    'h-full min-h-[clamp(20rem,38vw,38rem)] self-stretch [&_img]:size-full! rounded-[calc(var(--radius)*2)]! border-[length:var(--border-width,0.0625rem)] border-solid border-(--border)',
}

export const IMAGE = {
  box: 'relative block w-full overflow-hidden no-underline',
  // A shaped box: the picture fills it; `auto`: the picture sets the height.
  shaped: '[&_img]:absolute [&_img]:inset-0 [&_img]:size-full',
  natural: '[&_img]:block [&_img]:h-auto [&_img]:w-full',
  cover: '[&_img]:object-cover',
  contain: '[&_img]:object-contain',
  rounded: 'rounded-(--radius)',
  // A logo: one height, its own width.
  logo: 'block w-fit max-w-full no-underline [&_img]:block [&_img]:h-(--bk-image-height)! [&_img]:w-auto! [&_img]:max-w-full [&_img]:object-contain',
  quiet:
    '[&_img]:opacity-75 [&_img]:grayscale motion-safe:[&_img]:transition-[filter,opacity] motion-safe:[&_img]:duration-200 hover:[&_img]:opacity-100 hover:[&_img]:grayscale-0 [a:hover_&_img]:opacity-100 [a:hover_&_img]:grayscale-0',
  empty:
    'flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-(--radius) bg-(--muted) text-sm text-(--muted-foreground) [&_svg]:size-8',
}

/** The Icon block's sizes. */
export const ICON_SIZE = {
  tiny: 'size-3',
  xsmall: 'size-4',
  small: 'size-5',
  medium: 'size-8',
  large: 'size-12',
}

/** A product row's section with nothing to show (the canvas always has stand-in cards). */
export const HIDE_EMPTY = 'not-has-[[data-slot^=product-]]:hidden'

/** A numbered grid: outlined figures and a hairline over each card, lit as it is pointed at. */
export const NUMBERED = {
  grid: 'max-md:gap-y-8!',
  item: 'group/numbered',
  plaque:
    "m-0! mb-3! flex items-end gap-1 font-(family-name:--font-heading) leading-none after:ms-2 after:h-px after:flex-1 after:self-center after:bg-(--border) after:content-['']",
  prefix: 'pb-1 text-xs font-semibold tracking-[0.1em] text-(--muted-foreground) uppercase',
  figure:
    'text-4xl leading-none font-bold tracking-[0.02em] text-transparent tabular-nums [-webkit-text-stroke:0.09375rem_color-mix(in_srgb,var(--foreground)_38%,transparent)] group-focus-within/numbered:text-(--primary) group-focus-within/numbered:[-webkit-text-stroke-color:var(--primary)] group-hover/numbered:text-(--primary) group-hover/numbered:[-webkit-text-stroke-color:var(--primary)] motion-safe:transition-colors motion-safe:duration-200 md:text-[2.625rem]',
}
