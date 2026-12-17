/**
 * Class strings for the Blocks theme's cart page blocks (`blocks-cart-page-*.tsx`), on the theme
 * tokens. Buttons mark fill and border `!important` over the storefront's base reset. Pure.
 */

export const CART_TITLE = {
  root: 'flex items-baseline gap-3',
  heading:
    'm-0! font-(family-name:--font-heading)! text-3xl! font-semibold! text-(--foreground) md:text-4xl!',
  count: 'text-sm text-(--muted-foreground)',
}

export const LINES = {
  list: 'm-0 flex w-full list-none flex-col p-0',
  line: 'flex gap-4 max-[24rem]:gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-5 first:pt-0',
  image:
    'relative shrink-0 overflow-hidden rounded-(--radius) bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  sizes: { small: 'size-16', medium: 'size-24', large: 'size-32 max-[24rem]:size-24' },
  info: 'flex min-w-0 flex-1 flex-col gap-1',
  title: 'text-sm font-medium text-(--foreground) no-underline hover:underline underline-offset-4',
  variant: 'm-0 text-xs text-(--muted-foreground)',
  badge:
    'w-fit rounded-full bg-(--muted) px-2 py-0.5 text-[0.6875rem] font-medium text-(--foreground)',
  note: 'm-0 text-xs text-(--muted-foreground)',
  // Remove goes under the quantity where the two do not fit beside the price.
  actions: 'mt-2 flex flex-wrap items-center gap-x-4 gap-y-2',
  stepper:
    'inline-flex h-9 items-center rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input)',
  step: 'inline-flex size-9 items-center justify-center border-0! bg-transparent! text-base text-(--foreground) disabled:opacity-40',
  qty: 'w-8 text-center text-sm text-(--foreground)',
  remove:
    'border-0! bg-transparent! p-0 text-xs text-(--muted-foreground) underline underline-offset-4 hover:text-(--foreground)',
  price: 'shrink-0 text-sm font-medium text-(--foreground)',
}

export const NOTE = {
  root: 'flex w-full flex-col gap-2',
  label: 'text-sm font-medium text-(--foreground)',
  input:
    'min-h-[5rem] w-full resize-y rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 py-2 text-sm text-(--foreground) placeholder:text-(--muted-foreground)',
}

export const FREE = {
  root: 'flex w-full flex-col gap-2',
  text: 'm-0 text-sm text-(--foreground)',
  track: 'h-1.5 w-full overflow-hidden rounded-full bg-(--muted)',
  bar: 'h-full rounded-full bg-(--primary) transition-[width] duration-500 ease-(--ease-out)',
}

export const SUMMARY = {
  root: 'm-0 flex w-full flex-col gap-2 text-sm',
  row: 'flex items-baseline justify-between gap-4 text-(--muted-foreground)',
  value: 'text-(--foreground)',
  total:
    'mt-1 flex items-baseline justify-between gap-4 border-0 border-t-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pt-3 text-base font-semibold text-(--foreground)',
  tax: 'm-0 text-xs text-(--muted-foreground)',
}

export const CHECKOUT = {
  root: 'flex w-full flex-col gap-3',
  methods: 'm-0 flex list-none flex-wrap items-center gap-1.5 p-0',
  method:
    'rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-2 py-0.5 text-[0.6875rem] text-(--muted-foreground)',
}
