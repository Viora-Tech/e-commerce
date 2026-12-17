/**
 * Class strings for the second look of the cart page blocks: a small tight title with a way
 * back, round steppers, and a summary card with the code field, UPI price, EMI line and payment
 * marks. Chosen per block, so a cart saved without it keeps `blocks-cart-styles.ts`. On the theme
 * tokens; `!` where the storefront's base styles sit outside Tailwind's layers. Pure.
 */
import { LINES, SUMMARY } from './blocks-cart-styles'

const LINE = 'border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid!'

export const CART_TITLE_TIGHT = {
  root: 'flex items-center gap-3',
  back: `grid size-10 shrink-0 place-items-center rounded-full ${LINE} border-(--border) text-(--foreground)! no-underline hover:border-(--foreground)!`,
  words: 'flex flex-wrap items-baseline gap-x-3',
  heading:
    'm-0! font-(family-name:--font-heading)! text-[2rem]! leading-[1.1]! font-bold! tracking-[-0.02em]! normal-case! text-(--foreground)!',
  count: 'text-base text-(--muted-foreground)',
}

export const LINES_SOFT: typeof LINES = {
  ...LINES,
  line: 'grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-4 max-[24rem]:gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-6 first:pt-0 last:border-b-0 last:pb-0',
  image: `${LINES.image} size-20! rounded-[calc(var(--radius)*1.15)]!`,
  info: 'flex min-w-0 flex-col gap-1.5',
  title:
    'line-clamp-2 text-[0.9375rem] leading-normal font-medium text-(--foreground)! no-underline hover:underline underline-offset-4',
  badge:
    'my-0.5 w-fit rounded-full bg-(--primary) px-2 py-0.5 text-[0.6875rem] leading-normal font-semibold text-(--primary-foreground)',
  note: 'm-0 text-[0.8125rem] leading-[1.45] text-(--foreground)',
  actions: 'mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1',
  stepper: `inline-flex h-9 items-center overflow-hidden rounded-full ${LINE} border-(--border)`,
  step: 'inline-flex size-9 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]! disabled:cursor-default disabled:opacity-40',
  qty: 'min-w-8 text-center text-base text-(--foreground)',
  remove:
    'min-h-9 cursor-pointer border-0! bg-transparent! p-0! text-xs! text-(--muted-foreground)! underline underline-offset-4 hover:text-(--foreground)!',
  price: 'shrink-0 text-sm font-medium text-(--foreground)',
}

export const CART_SKIPPED =
  'mb-6 flex flex-col gap-2 rounded-[calc(var(--radius)*1.5)] border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--muted) p-4 text-base text-(--foreground) [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-sm [&_ul]:text-(--muted-foreground)'

export const SUMMARY_LARGE: typeof SUMMARY = {
  ...SUMMARY,
  root: 'm-0 flex w-full flex-col gap-4 text-[0.9375rem] leading-normal',
  value: 'text-right text-(--foreground)',
  total:
    'mt-2 flex items-baseline justify-between gap-4 border-0 border-t-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pt-3 text-base font-semibold text-(--foreground)',
  tax: 'm-0 text-xs text-(--foreground)',
}

export const SUMMARY_EXTRA = {
  /** The storefront's own code field, repainted: label, field and Apply in the card's look. */
  code: String.raw`w-full [&_.discount-field]:mt-0! [&_.discount-field]:mb-3! [&_.field\_\_label]:static! [&_.field\_\_label]:size-auto! [&_.field\_\_label]:overflow-visible! [&_.field\_\_label]:[clip-path:none]! [&_.field\_\_label]:text-sm! [&_.field\_\_label]:text-(--muted-foreground)! [&_input]:h-12! [&_input]:w-full! [&_input]:min-w-0! [&_input]:rounded-[calc(var(--radius)*0.85)]! [&_input]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_input]:bg-(--muted)! [&_input]:text-base! [&_input]:text-(--foreground)! [&_label]:min-w-0 [&_.discount-field\_\_form]:items-end! [&_.discount-field\_\_apply]:h-12! [&_.discount-field\_\_apply]:rounded-(--radius)! [&_.discount-field\_\_apply]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.discount-field\_\_apply]:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! [&_.discount-field\_\_apply]:text-sm! [&_.discount-field\_\_apply]:font-semibold! [&_.discount-field\_\_apply]:text-(--foreground)! [&_.discount-field\_\_chip]:border-(--border)! [&_.discount-field\_\_chip]:min-h-12 [&_.discount-field\_\_chip]:rounded-(--radius)!`,
  upi: 'flex flex-wrap justify-between gap-2 rounded-(--radius) border border-solid border-[color-mix(in_srgb,var(--color-success,#1f9254)_45%,transparent)] bg-[color-mix(in_srgb,var(--color-success,#1f9254)_12%,transparent)] px-4 py-3 text-sm font-semibold text-(--foreground)',
}

const TILE =
  'flex h-[1.875rem] items-center justify-center gap-2 overflow-hidden rounded-[0.375rem] bg-white px-[0.36rem] py-[0.3rem] shadow-[inset_0_0_0_0.0625rem_rgb(0_0_0/0.08)]'
export const PAY_MARKS = {
  root: 'm-0 flex list-none flex-wrap items-center justify-center gap-1.5 p-0',
  one: `${TILE} w-12`,
  pair: `${TILE} w-[5.25rem]`,
  mark: 'block h-full min-w-0 flex-1 [&>svg]:block [&>svg]:size-full!',
  words:
    'flex min-h-[1.875rem] items-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-2 text-xs whitespace-nowrap text-(--muted-foreground)',
}

/** The bar's place above the phone dock, and the chat button's room over it, are the shared ones. */
export const PHONE_BAR = {
  root: 'cart-checkout-bar border-t-(--border)! bg-(--background)! text-(--foreground)!',
  total: 'flex min-w-0 flex-col',
  label: 'text-xs text-(--muted-foreground)',
  amount: 'font-bold whitespace-nowrap',
  /** On the section: room under its last row, so the bar never covers it. */
  room: 'max-[46.8125rem]:has-[.cart-checkout-bar]:pb-22',
  /** On the summary's own button while the bar is there. */
  hide: 'max-[46.8125rem]:hidden!',
}
