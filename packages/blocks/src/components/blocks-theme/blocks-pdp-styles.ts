/**
 * Class strings for the Blocks theme's product page blocks (`blocks-pdp-*.tsx`), on the theme
 * tokens. Kept whole so Tailwind finds them (`*-styles.ts` is scanned). Pure.
 */

export const GALLERY = {
  root: 'flex w-full min-w-0 flex-col gap-3',
  // One sideways row that snaps: a phone swipes it, a computer moves it with the thumbnails.
  track:
    'flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-(--radius) bg-(--muted) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  slide: 'relative w-full shrink-0 snap-center overflow-hidden',
  ratio: { natural: 'aspect-[4/5]', square: 'aspect-square', portrait: 'aspect-[4/5]' },
  media: '[&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  natural: '[&_img]:object-contain',
  zoomButton:
    'absolute inset-0 z-[1] cursor-zoom-in border-0! bg-transparent! p-0 focus-visible:outline-2 focus-visible:outline-(--ring)',
  stacked: 'hidden md:grid md:grid-cols-2 md:gap-3',
  stackedItem: 'relative overflow-hidden rounded-(--radius) bg-(--muted)',
  thumbs: 'flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]',
  thumb:
    'relative size-16 shrink-0 overflow-hidden rounded-(--radius)! border-(length:max(1px,var(--border-width)))! border-solid! bg-(--muted)! p-0 [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  thumbOn: 'border-(--foreground)!',
  thumbOff: 'border-transparent! opacity-70 hover:opacity-100',
  dots: 'flex justify-center gap-1.5 md:hidden',
  dot: 'size-1.5 rounded-full bg-(--muted-foreground)/40',
  dotOn: 'size-1.5 rounded-full bg-(--foreground)',
  placeholder:
    'flex aspect-square w-full items-center justify-center rounded-(--radius) bg-(--muted) text-(--muted-foreground) [&_svg]:size-16',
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
}

export const PDP_PRICE = {
  root: 'flex flex-col gap-1',
  row: '[&_.price]:m-0! [&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-3! [&_.price__current]:font-(family-name:--font-body)! [&_.price__current]:font-semibold! [&_.price__current]:text-(--foreground)! [&_.price__compare]:text-(--muted-foreground)! [&_.price__save]:text-sm! [&_.price__save]:font-medium! [&_.price__save]:text-(--foreground)! [&_.price__badge]:rounded-full! [&_.price__badge]:bg-(--primary)! [&_.price__badge]:px-2! [&_.price__badge]:py-0.5! [&_.price__badge]:text-xs! [&_.price__badge]:text-(--primary-foreground)!',
  sizes: {
    small: '[&_.price__current]:text-lg! [&_.price__compare]:text-sm!',
    medium: '[&_.price__current]:text-2xl! [&_.price__compare]:text-base!',
    large: '[&_.price__current]:text-3xl! [&_.price__compare]:text-lg!',
  },
  noCompare: '[&_.price__compare]:hidden! [&_.price__save]:hidden! [&_.price__badge]:hidden!',
  noSaving: '[&_.price__save]:hidden!',
  tax: 'text-xs text-(--muted-foreground)',
}

export const VARIANTS = {
  root: 'flex flex-col gap-4',
  option: 'm-0 flex min-w-0 flex-col gap-2 border-0 p-0',
  legend: 'p-0 text-sm text-(--muted-foreground)',
  chosen: 'font-medium text-(--foreground)',
  buttons: 'flex flex-wrap gap-2',
  button:
    'inline-flex h-10 min-w-12 items-center justify-center rounded-(--radius)! border-(length:max(1px,var(--border-width)))! border-solid! px-4 text-sm font-medium transition-[background-color,border-color,color]',
  on: 'border-(--foreground)! bg-(--foreground)! text-(--background)!',
  off: 'border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)!',
  gone: 'line-through opacity-50',
  swatch:
    'relative inline-flex size-9 items-center justify-center rounded-full! border-(length:max(1px,var(--border-width)))! border-solid! bg-transparent! p-0.5 transition-[border-color]',
  swatchFill:
    'inline-flex size-full items-center justify-center rounded-full bg-(--muted) text-[0.625rem] font-semibold text-(--muted-foreground) uppercase',
  select:
    'h-10 w-full rounded-(--radius) border-(length:max(1px,var(--border-width))) border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)',
}

export const BUY = {
  root: 'flex w-full flex-col gap-3',
  row: 'flex w-full gap-3',
  grow: 'flex-1',
  full: 'w-full',
  stepper:
    'inline-flex h-10 shrink-0 items-center rounded-(--radius) border-(length:max(1px,var(--border-width))) border-solid border-(--input)',
  step: 'inline-flex size-10 items-center justify-center border-0! bg-transparent! text-lg text-(--foreground) disabled:opacity-40',
  count:
    'w-10 border-0 bg-transparent text-center text-sm text-(--foreground) [appearance:textfield]',
  error: 'text-sm text-[color-mix(in_oklab,#dc2626_85%,var(--foreground))]',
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
  root: 'flex flex-col gap-2 text-sm [&_.delivery-estimate]:m-0! [&_.delivery-estimate]:border-0! [&_.delivery-estimate]:bg-transparent! [&_.delivery-estimate]:p-0! [&_.delivery-estimate]:flex! [&_.delivery-estimate]:flex-col! [&_.delivery-estimate]:gap-2! [&_.delivery-estimate__heading]:m-0! [&_.delivery-estimate__heading]:text-sm! [&_.delivery-estimate__heading]:font-medium! [&_.delivery-estimate__heading]:text-(--foreground)! [&_.delivery-estimate__form]:flex! [&_.delivery-estimate__form]:gap-2! [&_input]:h-10! [&_input]:min-w-0! [&_input]:flex-1! [&_input]:rounded-(--radius)! [&_input]:border-(length:max(1px,var(--border-width)))! [&_input]:border-solid! [&_input]:border-(--input)! [&_input]:bg-transparent! [&_input]:px-3! [&_input]:text-(--foreground)! [&_button]:h-10! [&_button]:rounded-(--radius)! [&_button]:border-0! [&_button]:bg-(--primary)! [&_button]:px-4! [&_button]:text-sm! [&_button]:font-medium! [&_button]:text-(--primary-foreground)! [&_button:disabled]:opacity-50! [&_.delivery-estimate__result_p]:m-0! [&_.delivery-estimate__result_p]:text-(--muted-foreground)! [&_.delivery-estimate__change]:h-auto! [&_.delivery-estimate__change]:bg-transparent! [&_.delivery-estimate__change]:px-0! [&_.delivery-estimate__change]:text-(--foreground)! [&_.delivery-estimate__change]:underline!',
}

export const SHARE = {
  root: 'flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)',
  copy: 'h-9 rounded-full! border-(length:max(1px,var(--border-width)))! border-solid! border-(--border)! bg-transparent! px-3 text-sm text-(--foreground) hover:border-(--foreground)',
  link: 'inline-flex size-9 items-center justify-center rounded-full border-(length:max(1px,var(--border-width))) border-solid border-(--border) bg-transparent text-(--foreground) transition-[border-color] hover:border-(--foreground) [&_svg]:size-4',
}
