/**
 * The lit product page's looks (Waimers' Glide theme) over the shared buy box parts
 * (`product-gallery.tsx`, `product-buy-buttons.tsx`, `product-spec-grid.tsx` …): each part keeps
 * its own markup and behaviour and is dressed from here, on the theme tokens, so it follows the
 * colour scheme and Theme settings → Corners.
 *
 * `shopify-section` on every one drops our own storefront's look from the part's classes (the
 * `:not(:where(.shopify-section *))` rules), as on an imported theme's product page.
 *
 * `String.raw` and `\_`: Tailwind reads a bare `_` in a selector as a space, so a class named
 * `price__current` must be written `price\_\_current` in the source. Pure; kept whole so Tailwind
 * finds every class.
 */

const PART = 'shopify-section'

/** The stage: whole pictures on the surface colour with a light of the accent behind them. */
export const LIT_GALLERY = [
  PART,
  'w-full min-w-0',
  String.raw`[&_.product-gallery\_\_stage]:overflow-hidden! [&_.product-gallery\_\_stage]:rounded-[calc(var(--radius)*1.5)]! [&_.product-gallery\_\_stage]:border! [&_.product-gallery\_\_stage]:border-solid! [&_.product-gallery\_\_stage]:border-(--border)! [&_.product-gallery\_\_stage]:bg-(--muted)! [&_.product-gallery\_\_stage]:bg-[image:radial-gradient(70%_60%_at_50%_42%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent_75%)]! [&_.product-gallery\_\_stage]:shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]! min-[61.875rem]:[&_.product-gallery\_\_stage]:rounded-[calc(var(--radius)*2)]!`,
  String.raw`[&_.product-gallery\_\_main]:bg-transparent!`,
  String.raw`[&_.product-gallery\_\_nav]:size-11! [&_.product-gallery\_\_nav]:rounded-(--radius)! [&_.product-gallery\_\_nav]:border! [&_.product-gallery\_\_nav]:border-solid! [&_.product-gallery\_\_nav]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.product-gallery\_\_nav]:bg-[color-mix(in_srgb,var(--muted)_86%,transparent)]! [&_.product-gallery\_\_nav]:text-(--foreground)!`,
  String.raw`[&_.product-gallery\_\_rail]:mt-3!`,
  String.raw`[&_.product-gallery\_\_thumb]:overflow-hidden! [&_.product-gallery\_\_thumb]:rounded-(--radius)! [&_.product-gallery\_\_thumb]:border! [&_.product-gallery\_\_thumb]:border-solid! [&_.product-gallery\_\_thumb]:border-(--border)! [&_.product-gallery\_\_thumb]:bg-(--muted)! [&_.product-gallery\_\_thumb.is-active]:border-(--primary)! [&_.product-gallery\_\_thumb.is-active]:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--primary)_30%,transparent)]!`,
].join(' ')

export const LIT_RATING = [
  PART,
  'flex! text-(--foreground)',
  String.raw`[&_.product-info\_\_rating--invite_svg]:text-[color-mix(in_srgb,var(--foreground)_22%,transparent)]! [&_.product-info\_\_rating--invite>:last-child]:underline! [&_.product-info\_\_rating--invite>:last-child]:underline-offset-2!`,
].join(' ')

/** A price's "−10%" as a soft pill of the accent. */
const PILL =
  '[&_.badge]:rounded-full! [&_.badge]:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]! [&_.badge]:px-2! [&_.badge]:py-[0.1875rem]! [&_.badge]:text-xs! [&_.badge]:leading-[1.5]! [&_.badge]:font-semibold! [&_.badge]:tracking-[0.01em]! [&_.badge]:text-(--primary)!'

export const LIT_PRICE = [
  PART,
  PILL,
  String.raw`[&_.price\_\_current]:text-[clamp(1.75rem,1.5rem+0.8vw,2.25rem)]! [&_.price\_\_current]:font-bold! [&_.price\_\_current]:tracking-[-0.03em]! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-[color-mix(in_srgb,var(--foreground)_50%,var(--background))]!`,
].join(' ')

/** The line with the price by UPI, and the sheet it opens. */
export const LIT_UPI = [
  PART,
  '[&_.payment-signals]:m-0! [&_.payment-signals]:rounded-(--radius)! [&_.payment-signals]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! [&_.payment-signals]:px-3! [&_.payment-signals]:py-2.5!',
].join(' ')

export const LIT_PICKER = [
  PART,
  String.raw`[&_.variant-picker\_\_option-name]:font-semibold! [&_.variant-picker\_\_option-name]:tracking-normal! [&_.variant-picker\_\_option-name]:normal-case!`,
  String.raw`[&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:min-h-11! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:rounded-[calc(var(--radius)*0.8333)]! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]!`,
  String.raw`[&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:border-(--primary)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:text-(--foreground)!`,
  // Picked while sold out: ink, its name crossed out on it.
  String.raw`[&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:border-(--foreground)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:bg-(--foreground)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:text-(--background)!`,
].join(' ')

export const LIT_STOCK = PART

export const LIT_BUY = [
  PART,
  'w-full [&>[data-quantity-breaks]]:mb-4!',
  '[&_.quantity-input]:h-13! [&_.quantity-input]:min-h-13! [&_.quantity-input]:rounded-(--radius)! [&_.quantity-input]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]!',
  // The number field hides its own ring (component-quantity.css), so its box shows one.
  String.raw`[&_.quantity-input:has(.quantity-input\_\_field:focus-visible)]:[outline:0.125rem_solid_var(--foreground)]! [&_.quantity-input:has(.quantity-input\_\_field:focus-visible)]:outline-offset-[0.125rem]! [&_.quantity-input\_\_button:focus-visible]:[outline:0.125rem_solid_var(--foreground)]! [&_.quantity-input\_\_button:focus-visible]:outline-offset-[-0.125rem]!`,
  String.raw`[&_.buy-buttons\_\_submit]:h-13! [&_.buy-buttons\_\_submit]:rounded-(--radius)! [&_.buy-buttons\_\_submit]:text-[0.9375rem]! [&_.buy-buttons\_\_submit]:font-semibold! [&_.buy-buttons\_\_submit]:normal-case! [&_.buy-buttons\_\_submit]:tracking-normal!`,
  String.raw`[&_.buy-buttons\_\_submit:not(:disabled)]:border-0! [&_.buy-buttons\_\_submit:not(:disabled,.buy-buttons\_\_submit--preorder)]:bg-(--button,var(--primary))! [&_.buy-buttons\_\_submit:not(:disabled)]:bg-[image:linear-gradient(to_bottom,rgb(255_255_255/0.1),transparent)]! [&_.buy-buttons\_\_submit:not(:disabled)]:shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.18),0_0.0625rem_0.125rem_rgb(0_0_0/0.3),0_0.5rem_1.5rem_-0.5rem_color-mix(in_oklab,var(--button,var(--primary))_60%,transparent)]!`,
  String.raw`[&_.buy-buttons\_\_buy-now]:h-12! [&_.buy-buttons\_\_buy-now]:rounded-(--radius)! [&_.buy-buttons\_\_buy-now]:border! [&_.buy-buttons\_\_buy-now]:border-solid! [&_.buy-buttons\_\_buy-now]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.buy-buttons\_\_buy-now]:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! [&_.buy-buttons\_\_buy-now]:text-sm! [&_.buy-buttons\_\_buy-now]:font-semibold! [&_.buy-buttons\_\_buy-now]:tracking-normal! [&_.buy-buttons\_\_buy-now]:normal-case! [&_.buy-buttons\_\_buy-now]:text-(--foreground)!`,
].join(' ')

/** The main details as small tiles of their own, two in a row. */
export const LIT_SPECS = [
  PART,
  String.raw`[&_.spec-grid]:m-0! [&_.spec-grid]:gap-2! [&_.spec-grid]:bg-transparent! [&_.spec-grid]:p-0! [&_.spec-grid\_\_group]:px-0! [&_.spec-grid\_\_item]:rounded-(--radius)! [&_.spec-grid\_\_item]:border! [&_.spec-grid\_\_item]:border-solid! [&_.spec-grid\_\_item]:border-(--border)! [&_.spec-grid\_\_item]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! [&_.spec-grid\_\_item]:p-3!`,
  String.raw`[&_.spec-grid\_\_label]:text-xs/[1.5]! [&_.spec-grid\_\_label]:font-medium! [&_.spec-grid\_\_label]:tracking-normal! [&_.spec-grid\_\_label]:text-[color-mix(in_srgb,var(--foreground)_50%,var(--background))]! [&_.spec-grid\_\_label]:normal-case! [&_.spec-grid\_\_value]:text-sm/[1.5]! [&_.spec-grid\_\_value]:font-semibold! [&_.spec-grid\_\_value]:tracking-[-0.01em]! [&_.spec-grid\_\_icon]:text-(--primary)!`,
].join(' ')

export const LIT_TRUST = [
  PART,
  String.raw`[&_.trust-badges]:m-0! [&_.trust-badges]:rounded-(--radius)! [&_.trust-badges]:border-(--border)! [&_.trust-badges\_\_item]:border-(--border)! [&_.trust-badges\_\_item]:text-[0.8125rem]! [&_.trust-badges\_\_item:not(.trust-badges\_\_item--ask)_.trust-badges\_\_icon]:text-(--primary)!`,
].join(' ')

/** Hairline rows that open, touching each other. */
export const LIT_FOLDS = [
  PART,
  'flex flex-col',
  String.raw`[&_.product-accordion]:m-0! [&_.product-accordion]:rounded-none! [&_.product-accordion]:bg-transparent! [&_.product-accordion]:px-0! [&_.product-accordion]:shadow-[inset_0_-0.0625rem_0_var(--border)]! [&_.product-accordion\_\_title]:text-[0.9375rem]! [&_.product-accordion\_\_title]:font-semibold! [&_.product-accordion\_\_title]:tracking-normal! [&_.product-accordion\_\_title]:normal-case!`,
  // The theme's round toggle: a plus that folds into a minus, filled while open.
  String.raw`[&_.product-accordion\_\_toggle]:relative [&_.product-accordion\_\_toggle]:size-7! [&_.product-accordion\_\_toggle]:flex-none [&_.product-accordion\_\_toggle]:rounded-full! [&_.product-accordion\_\_toggle]:border! [&_.product-accordion\_\_toggle]:border-solid! [&_.product-accordion\_\_toggle]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.product-accordion\_\_toggle]:bg-transparent! [&_.product-accordion\_\_toggle]:text-[0]! [&_.product-accordion\_\_toggle]:text-(--muted-foreground)! [&_.product-accordion\_\_toggle]:motion-safe:transition-colors`,
  String.raw`[&_.product-accordion\_\_toggle]:before:absolute [&_.product-accordion\_\_toggle]:before:top-1/2 [&_.product-accordion\_\_toggle]:before:left-1/2 [&_.product-accordion\_\_toggle]:before:h-0.5 [&_.product-accordion\_\_toggle]:before:w-3 [&_.product-accordion\_\_toggle]:before:[transform:translate(-50%,-50%)]! [&_.product-accordion\_\_toggle]:before:rounded-[0.0625rem] [&_.product-accordion\_\_toggle]:before:bg-current [&_.product-accordion\_\_toggle]:before:content-['']!`,
  String.raw`[&_.product-accordion\_\_toggle]:after:absolute [&_.product-accordion\_\_toggle]:after:top-1/2 [&_.product-accordion\_\_toggle]:after:left-1/2 [&_.product-accordion\_\_toggle]:after:h-0.5 [&_.product-accordion\_\_toggle]:after:w-3 [&_.product-accordion\_\_toggle]:after:[transform:translate(-50%,-50%)_rotate(90deg)]! [&_.product-accordion\_\_toggle]:after:rounded-[0.0625rem] [&_.product-accordion\_\_toggle]:after:bg-current [&_.product-accordion\_\_toggle]:after:content-['']! [&_.product-accordion\_\_toggle]:motion-safe:after:transition-transform [&_.product-accordion\_\_toggle]:motion-safe:after:duration-300`,
  String.raw`[&_.product-accordion[open]_.product-accordion\_\_toggle]:border-(--primary)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:bg-(--primary)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:text-(--background)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:after:[transform:translate(-50%,-50%)_rotate(0deg)]!`,
].join(' ')

/** The floating bar with Add to cart: glass on a strong hairline. */
export const GLASS_BAR = [
  PART,
  '[&_.sticky-atc]:border-0! [&_.sticky-atc]:bg-transparent! [&_.sticky-atc]:shadow-none! [&_.sticky-atc]:backdrop-filter-none!',
  String.raw`[&_.sticky-atc\_\_inner]:rounded-[calc(var(--radius)*1.5)]! [&_.sticky-atc\_\_inner]:border! [&_.sticky-atc\_\_inner]:border-solid! [&_.sticky-atc\_\_inner]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.sticky-atc\_\_inner]:bg-[color-mix(in_srgb,var(--muted)_86%,transparent)]! [&_.sticky-atc\_\_inner]:shadow-[0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.2)]! [&_.sticky-atc\_\_inner]:backdrop-blur-[1.25rem]! [&_.sticky-atc\_\_inner]:backdrop-saturate-150!`,
  String.raw`[&_.price\_\_save]:hidden! [&_.sticky-atc\_\_image]:rounded-[calc(var(--radius)*0.6667)]! [&_.sticky-atc\_\_submit]:rounded-(--radius)! max-[46.8125rem]:[&_.sticky-atc\_\_submit]:px-3! [&_.sticky-atc\_\_submit]:border-(--button,var(--primary))! [&_.sticky-atc\_\_submit]:bg-(--button,var(--primary))! [&_.sticky-atc\_\_submit]:font-semibold! [&_.sticky-atc\_\_submit]:tracking-normal! [&_.sticky-atc\_\_submit]:text-(--button-foreground,var(--primary-foreground))! [&_.sticky-atc\_\_submit]:normal-case!`,
].join(' ')

/** The accessories to tick, in a card with a tinted heading row. */
export const ADD_ONS = {
  root: 'overflow-hidden rounded-[calc(var(--radius)*1.5)] border border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]',
  heading:
    'm-0! border-b border-solid border-(--border) bg-[color-mix(in_srgb,var(--border)_26%,var(--background))] px-4! py-3! text-xs! leading-normal! tracking-[0.06em]! text-(--muted-foreground)! uppercase!',
  list: 'm-0! flex list-none! flex-col p-0!',
  row: 'm-0! flex items-center gap-3 px-4! py-3! not-first:border-t not-first:border-solid not-first:border-(--border) hover:bg-[color-mix(in_srgb,var(--border)_20%,var(--background))] has-[input:checked]:bg-[color-mix(in_srgb,var(--primary)_8%,var(--background))] has-[input:checked]:shadow-[inset_0.125rem_0_0_var(--primary)] motion-safe:transition-[background-color] motion-safe:duration-200 max-[29.9375rem]:flex-wrap',
  label: 'flex min-w-0 flex-auto cursor-pointer items-center gap-3',
  check: 'm-0! size-[1.125rem]! flex-none cursor-pointer accent-(--primary)',
  picture:
    'size-10 flex-none overflow-hidden rounded-[calc(var(--radius)*0.5)] [&_img]:size-full! [&_img]:object-cover!',
  title: 'line-clamp-2 text-sm leading-[1.35]',
  select:
    'h-auto! max-w-[40%] flex-none rounded-[calc(var(--radius)*0.5)]! border! border-solid! border-(--border)! bg-(--background)! px-2! py-1! text-[0.8125rem]! text-(--foreground)! max-[29.9375rem]:order-3 max-[29.9375rem]:max-w-full max-[29.9375rem]:min-w-0 max-[29.9375rem]:flex-[1_1_100%]',
  price: `${PART} ${PILL} w-auto! flex-none text-base font-medium tabular-nums`,
}

const PROSE =
  'grid gap-4 text-base leading-[1.7] [&_a]:underline [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-(--radius) [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:pl-[1.2em] [&_p]:m-0! [&_table]:block [&_table]:h-auto! [&_table]:max-w-full [&_table]:overflow-x-auto [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-[1.2em]'

/** A description set as a page: a reading measure, numbered parts, quiet rows. */
export const WRITE_UP = {
  root: 'grid w-full gap-14 text-(--foreground)',
  part: 'grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-3 not-first:border-t not-first:border-solid not-first:border-(--border) not-first:pt-8',
  number:
    'pt-1.5 font-(family-name:--font-heading) text-[0.8125rem] font-bold tracking-[0.1em] text-(--primary)',
  body: 'grid max-w-[78ch] gap-4 text-base min-[61.875rem]:pr-[20rem]',
  title:
    'm-0! text-[clamp(1.375rem,2vw,1.75rem)]! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!',
  intro: `${PROSE} [&_p]:max-w-[68ch]`,
  prose: `${PROSE} [&_p]:max-w-[64ch]`,
  rows: 'm-0 w-full text-[0.9375rem]',
  row: 'flex gap-4 border-b border-solid border-(--border) px-2 py-3',
  label: 'm-0 w-[34%] shrink-0 text-[0.8125rem] font-semibold text-(--primary) max-md:w-[40%]',
  value: 'm-0 tabular-nums',
}

/** Size guide, size table and spec groups: the theme's own look (`section-product-size-*.css`). */
export const MEASURES = `${PART} mb-16! w-full [&>*]:mt-0!`

/** The reviews panel: a card the Reviews app's widget sits in. */
export const REVIEWS_CARD =
  'w-full rounded-[calc(var(--radius)*2)] border border-solid border-(--border) bg-(--muted) p-[clamp(1rem,2.5vw,2rem)] text-(--foreground) shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]'
