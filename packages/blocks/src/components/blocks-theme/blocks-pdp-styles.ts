/**
 * Class strings for the Blocks theme's product page blocks (`blocks-pdp-*.tsx`), on the theme
 * tokens. Kept whole so Tailwind finds them (`*-styles.ts` is scanned). `String.raw` and
 * `\_` as in `blocks-card-styles.ts`. Pure.
 */

export const GALLERY = {
  root: 'flex w-full min-w-0 flex-col gap-3',
  // One sideways row that snaps: a phone swipes it, a computer moves it with the thumbnails.
  track:
    'flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-(--radius) bg-(--muted) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  slide: 'relative w-full shrink-0 snap-center overflow-hidden',
  ratio: {
    natural: 'aspect-[4/5]',
    square: 'aspect-square',
    portrait: 'aspect-[4/5]',
    wide: 'aspect-[4/3]',
  },
  media: '[&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  natural: '[&_img]:object-contain',
  zoomButton:
    'absolute inset-0 z-[1] cursor-zoom-in border-0! bg-transparent! p-0 focus-visible:outline-2 focus-visible:outline-(--ring)',
  stacked: 'hidden md:grid md:grid-cols-2 md:gap-3',
  stackedItem: 'relative overflow-hidden rounded-(--radius) bg-(--muted)',
  thumbs: 'flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]',
  thumb:
    'relative size-16 shrink-0 overflow-hidden rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! bg-(--muted)! p-0 [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  thumbOn: 'border-(--foreground)!',
  thumbOff: 'border-transparent! opacity-70 hover:opacity-100',
  dots: 'flex justify-center gap-1.5 md:hidden',
  dot: 'size-1.5 rounded-full bg-(--muted-foreground)/40',
  dotOn: 'size-1.5 rounded-full bg-(--foreground)',
  placeholder:
    'flex aspect-square w-full items-center justify-center rounded-(--radius) bg-(--muted) text-(--muted-foreground) [&_svg]:size-16',
}

/** The variant picker's fine look: hairline pills and round swatches with an accent ring. */
export const FINE = {
  option: 'm-0 flex min-w-0 flex-col border-0 p-0',
  legend: 'mb-2! flex items-baseline gap-2 p-0 text-sm text-(--foreground)',
  name: 'font-medium tracking-[0.01em] uppercase',
  chosen: 'text-(--muted-foreground)',
  swatches: 'flex flex-wrap gap-3',
  button:
    'inline-flex h-11 min-w-12 cursor-pointer items-center justify-center rounded-(--radius)! border! border-solid! px-3! text-sm! transition-[background-color,border-color,color]',
  gone: 'line-through',
  goneOff: 'text-(--muted-foreground)!',
  swatch:
    'relative inline-flex size-9 cursor-pointer items-center justify-center overflow-visible rounded-full! border! border-solid! bg-transparent! p-0! transition-[border-color,box-shadow]',
  swatchOn: 'border-(--primary)! shadow-[0_0_0_2px_var(--background),0_0_0_3px_var(--primary)]!',
  swatchGone:
    "opacity-55 [&>span]:after:absolute [&>span]:after:top-1/2 [&>span]:after:left-1/2 [&>span]:after:h-0.5 [&>span]:after:w-[142%] [&>span]:after:-translate-1/2 [&>span]:after:-rotate-45 [&>span]:after:bg-(--foreground) [&>span]:after:shadow-[0_-1px_0_var(--background),0_1px_0_var(--background)] [&>span]:after:content-['']",
  fill: 'relative inline-flex size-full items-center justify-center overflow-hidden rounded-full text-[0.625rem] [&_img]:size-full! [&_img]:object-cover! font-semibold text-(--muted-foreground) uppercase',
}

/** The framed look: whole pictures on the page's own ground inside a hairline. */
export const FRAME = {
  root: 'gap-4!',
  stage:
    'group/stage relative after:pointer-events-none after:absolute after:inset-0 after:rounded-(--radius) after:border after:border-solid after:border-(--border) after:content-[""]',
  track: 'bg-(--background)!',
  dots: 'pt-6 -mb-3.25! gap-2!',
  contain: '[&_img]:size-full! [&_img]:object-contain!',
  // The disabled end's arrow stays out of sight too until the pointer is over the picture.
  nav: 'absolute! top-1/2 z-[3] inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--border)! bg-(--background)! p-0! text-(--foreground)! opacity-0 transition-[opacity,background-color,color] group-hover/stage:opacity-100 focus-visible:opacity-100 hover:bg-(--foreground)! hover:text-(--background)! disabled:opacity-0! group-hover/stage:disabled:opacity-30! max-md:hidden',
}

export const RAIL = {
  root: 'hidden min-w-0 items-center gap-2 md:flex',
  arrow:
    'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--border)! bg-(--background)! p-0! text-(--foreground)! transition-colors hover:bg-(--foreground)! hover:text-(--background)! disabled:pointer-events-none disabled:opacity-30',
  strip:
    'flex min-w-0 flex-1 gap-3 overflow-x-auto p-[0.1875rem] [mask-image:linear-gradient(to_right,#000_calc(100%-2.25rem),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  thumb:
    'relative size-20 shrink-0 cursor-pointer overflow-hidden rounded-(--radius)! border! border-solid! border-transparent! bg-(--border)! p-0! transition-opacity [&_img]:size-full! [&_img]:object-cover',
  on: 'shadow-[0_0_0_2px_var(--primary)]!',
  off: 'opacity-60 hover:border-(--foreground)! hover:opacity-100',
}

export const ZOOM = {
  dialog:
    'm-auto h-dvh max-h-none w-dvw max-w-none border-0 bg-(--background) p-0 backdrop:bg-black/60 [&_img]:size-full [&_img]:object-contain',
  close:
    'absolute top-4 right-4 z-[1] inline-flex size-10 items-center justify-center rounded-full border-0! bg-(--muted)! text-(--foreground)',
}

export const TITLE_SIZE = {
  small: 'text-xl! md:text-2xl!',
  medium: 'text-2xl! md:text-3xl!',
  large: 'text-3xl! md:text-4xl!',
  /** The theme's own section heading size. */
  heading: 'text-2xl leading-[1.2]! text-balance',
  /** The Heading block's big and tight look. */
  tight:
    'text-[clamp(1.875rem,1.3rem+2.5vw,3.5rem)]! leading-[1.1]! font-bold! tracking-[-0.03em]! normal-case! text-balance',
  /** Beside a gallery: a little smaller, closer together. */
  buyBox:
    'm-0! text-[clamp(1.75rem,1.25rem+1.7vw,3rem)]! leading-[1.06]! font-bold! tracking-[-0.035em]! normal-case!',
}

export const PDP_PRICE = {
  root: 'flex flex-col gap-1',
  row: String.raw`[&_.price]:m-0! [&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-3! [&_.price\_\_current]:font-(family-name:--font-body)! [&_.price\_\_current]:font-semibold! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-(--muted-foreground)! [&_.price\_\_save]:text-sm! [&_.price\_\_save]:font-medium! [&_.price\_\_save]:text-(--foreground)! [&_.price\_\_badge]:rounded-full! [&_.price\_\_badge]:bg-(--primary)! [&_.price\_\_badge]:px-2! [&_.price\_\_badge]:py-0.5! [&_.price\_\_badge]:text-xs! [&_.price\_\_badge]:text-(--primary-foreground)!`,
  sizes: {
    small: String.raw`[&_.price\_\_current]:text-lg! [&_.price\_\_compare]:text-sm!`,
    medium: String.raw`[&_.price\_\_current]:text-2xl! [&_.price\_\_compare]:text-base!`,
    large: String.raw`[&_.price\_\_current]:text-3xl! [&_.price\_\_compare]:text-lg!`,
  },
  noCompare: String.raw`[&_.price\_\_compare]:hidden! [&_.price\_\_save]:hidden! [&_.price\_\_badge]:hidden!`,
  noSaving: String.raw`[&_.price\_\_save]:hidden!`,
  tax: 'text-xs text-(--muted-foreground)',
}

export const VARIANTS = {
  root: 'flex flex-col gap-4',
  option: 'm-0 flex min-w-0 flex-col gap-2 border-0 p-0',
  legend: 'p-0 text-sm text-(--muted-foreground)',
  chosen: 'font-medium text-(--foreground)',
  buttons: 'flex flex-wrap gap-2',
  button:
    'inline-flex h-10 min-w-12 items-center justify-center rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! px-4 text-sm font-medium transition-[background-color,border-color,color]',
  on: 'border-(--foreground)! bg-(--foreground)! text-(--background)!',
  off: 'border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)!',
  gone: 'line-through opacity-50',
  swatch:
    'relative inline-flex size-9 items-center justify-center rounded-full! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! bg-transparent! p-0.5 transition-[border-color]',
  swatchFill:
    'inline-flex size-full items-center justify-center rounded-full bg-(--muted) text-[0.625rem] font-semibold text-(--muted-foreground) uppercase',
  select:
    'h-10 w-full rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)',
}

export const BUY = {
  root: 'flex w-full flex-col gap-3',
  // On a narrow phone the button goes under the quantity. Its width to wrap at is a little more
  // than "Added to cart", so the row does not jump when the words on it change.
  row: 'flex w-full flex-wrap gap-3',
  grow: 'flex-[1_1_10.75rem]',
  full: 'w-full',
  stepper:
    'inline-flex h-10 shrink-0 items-center rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input)',
  pill: 'h-12! rounded-full! border! border-solid! border-(--border)!',
  stepTall: 'h-full! cursor-pointer disabled:opacity-100!',
  countTall: 'text-base!',
  /** A dark, tall button with the cart beside its words. */
  dark: 'h-14! gap-2! px-6! text-sm! font-(family-name:--font-heading)! font-semibold! tracking-[0.01em]! uppercase! border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-(--background)! hover:text-(--foreground)!',
  step: 'inline-flex size-10 items-center justify-center border-0! bg-transparent! text-lg text-(--foreground) disabled:opacity-40',
  count:
    'w-10 border-0 bg-transparent text-center text-sm text-(--foreground) [appearance:textfield]',
  error: 'text-sm text-[color-mix(in_oklab,#dc2626_85%,var(--foreground))]',
}

/** A sold out product's signup panel (the app's form is styled from here, by place). */
export const NOTIFY = {
  root: 'grid gap-6 rounded-(--radius) border border-solid border-(--border) bg-(--background) p-6 [&_form]:m-0 [&_form]:grid [&_form]:gap-3 [&_form_label]:text-[0.8125rem] [&_form_label]:font-semibold [&_form>div]:grid [&_form>div]:gap-3 [&_form>div>div]:grid [&_form>div>div]:min-w-0 [&_form>div>div]:gap-1 [&_input:not([type=checkbox])]:w-full! [&_input:not([type=checkbox])]:min-w-0 [&_input:not([type=checkbox])]:rounded-(--radius)! [&_input:not([type=checkbox])]:border! [&_input:not([type=checkbox])]:border-solid! [&_input:not([type=checkbox])]:border-(--border)! [&_input:not([type=checkbox])]:bg-(--background)! [&_input:not([type=checkbox])]:p-3! [&_input:not([type=checkbox])]:text-base! [&_form>button]:w-full [&_form>p]:m-0 [&_form>p]:text-xs [&_form>p]:text-(--muted-foreground)',
  compact:
    'gap-2! rounded-[calc(var(--radius)*1.5)] bg-(--muted) p-4! [&_p]:text-sm [&_p:first-of-type]:text-lg [&_p:first-of-type]:leading-[1.2]',
  head: 'grid gap-2',
  chip: 'inline-flex items-center gap-1.5 justify-self-start rounded-full bg-[color-mix(in_srgb,#b3261e_14%,transparent)] px-2.5 py-1 font-(family-name:--font-heading) text-[0.6875rem] font-semibold tracking-[0.08em] whitespace-nowrap text-[#b3261e] uppercase',
  dot: 'size-1.5 shrink-0 rounded-full bg-current',
  heading: 'm-0 font-(family-name:--font-heading) text-xl leading-tight font-semibold',
  text: 'm-0 text-(--muted-foreground)',
}

export const STOCK = {
  root: 'flex items-center gap-2 text-sm',
  dot: 'size-2 shrink-0 rounded-full',
  in: 'bg-[#16a34a]',
  low: 'bg-[#f59e0b]',
  out: 'bg-(--muted-foreground)',
}

export const DELIVERY = {
  // The shared PIN check (`.delivery-estimate`) on the Blocks tokens.
  root: String.raw`flex flex-col gap-2 text-sm [&_.delivery-estimate]:m-0! [&_.delivery-estimate]:border-0! [&_.delivery-estimate]:bg-transparent! [&_.delivery-estimate]:p-0! [&_.delivery-estimate]:flex! [&_.delivery-estimate]:flex-col! [&_.delivery-estimate]:gap-2! [&_.delivery-estimate\_\_heading]:m-0! [&_.delivery-estimate\_\_heading]:text-sm! [&_.delivery-estimate\_\_heading]:font-medium! [&_.delivery-estimate\_\_heading]:text-(--foreground)! [&_.delivery-estimate\_\_form]:flex! [&_.delivery-estimate\_\_form]:gap-2! [&_input]:h-10! [&_input]:min-w-0! [&_input]:flex-1! [&_input]:rounded-(--radius)! [&_input]:border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! [&_input]:border-solid! [&_input]:border-(--input)! [&_input]:bg-transparent! [&_input]:px-3! [&_input]:text-(--foreground)! [&_button]:h-10! [&_button]:rounded-(--radius)! [&_button]:border-0! [&_button]:bg-(--primary)! [&_button]:px-4! [&_button]:text-sm! [&_button]:font-medium! [&_button]:text-(--primary-foreground)! [&_button:disabled]:opacity-50! [&_.delivery-estimate\_\_result_p]:m-0! [&_.delivery-estimate\_\_result_p]:text-(--muted-foreground)! [&_.delivery-estimate\_\_change]:h-auto! [&_.delivery-estimate\_\_change]:bg-transparent! [&_.delivery-estimate\_\_change]:px-0! [&_.delivery-estimate\_\_change]:text-(--foreground)! [&_.delivery-estimate\_\_change]:underline!`,
}

export const SHARE = {
  root: 'flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)',
  plain:
    'inline-flex size-7 items-center justify-center text-(--foreground)! hover:text-(--primary)!',
  copy: 'h-9 rounded-full! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border)! bg-transparent! px-3 text-sm text-(--foreground) hover:border-(--foreground)',
  pill: 'inline-flex items-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-3 py-1 text-sm leading-5 text-(--foreground)! no-underline outline-none hover:border-(--foreground) focus-visible:ring-2 focus-visible:ring-(--ring)',
  link: 'inline-flex size-9 items-center justify-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-transparent text-(--foreground) transition-[border-color] hover:border-(--foreground) [&_svg]:size-4',
}
