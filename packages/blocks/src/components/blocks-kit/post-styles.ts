/** The Posts block's classes, whole so Tailwind finds them. */

export const POSTS = {
  /** A row to swipe on a phone; columns of even height from a tablet. */
  shelf:
    'm-0! grid w-full list-none auto-cols-[min(72vw,17.5rem)] auto-rows-fr grid-flow-col gap-(--post-gap) overflow-x-auto p-0! pb-3! snap-x snap-mandatory [scrollbar-width:none] md:auto-cols-auto md:grid-flow-row md:grid-cols-2 md:overflow-visible [&::-webkit-scrollbar]:hidden',
  cell: 'relative flex snap-start',
  columns: {
    2: '',
    3: 'lg:grid-cols-3',
    4: 'lg:grid-cols-4',
  } as Record<number, string>,
}

export const POST_CARD =
  'group/post relative flex min-h-[13.75rem] w-full flex-col gap-3 rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-(--border) bg-[color-mix(in_srgb,var(--foreground)_3%,var(--background))] p-6! transition-[transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] focus-within:border-[color-mix(in_srgb,var(--primary)_55%,transparent)] hover:border-[color-mix(in_srgb,var(--primary)_55%,transparent)] hover:shadow-[0_1rem_2rem_-1.125rem_rgb(0_0_0/45%)] motion-safe:hover:-translate-y-1 motion-reduce:transition-none'

/** The card on the theme's card surface, its words as typed: a small bold title. */
export const POST_CARD_RAISED =
  'rounded-[calc(var(--radius)*1.5)]! bg-(--muted)! shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]! hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_h3]:text-lg! [&_h3]:leading-[1.2]! [&_h3]:font-bold! [&_h3]:tracking-[-0.02em]! [&_h3]:capitalize! [&>p:last-child]:transition-transform motion-safe:hover:[&>p:last-child]:translate-x-1 motion-safe:[&>p:last-child]:tracking-normal! [&>p:first-child]:tracking-normal! [&>p:first-child]:normal-case!'

/** One piece of a post each. The title is the card's link: its box covers the whole card. */
export const POST_PIECE = {
  label: 'text-xs leading-[1.4] font-bold tracking-widest text-(--primary) uppercase',
  title:
    'm-0! line-clamp-2 font-(family-name:--font-heading)! text-xl! leading-[1.2]! font-normal! tracking-normal! uppercase! [text-wrap:wrap]!',
  link: 'text-inherit no-underline after:absolute after:inset-0 after:z-[1] after:content-[""]',
  excerpt: 'line-clamp-3 text-sm leading-normal text-(--muted-foreground)',
  date: 'text-xs leading-normal text-(--muted-foreground)',
  more: 'mt-auto! pt-3 text-sm leading-[1.4] font-semibold group-hover/post:text-(--primary) motion-safe:transition-[letter-spacing,color] motion-safe:duration-300 motion-safe:group-hover/post:tracking-[0.03em]',
}
