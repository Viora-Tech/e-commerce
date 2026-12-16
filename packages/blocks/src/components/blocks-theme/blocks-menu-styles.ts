/**
 * Class strings of the Menu block's looks (a footer column that folds on a phone, a small row of
 * policies with dots between). Kept whole here so Tailwind finds them (`*-styles.ts` is
 * scanned). Pure.
 */
export const MENU = {
  heading: 'text-sm font-medium',
  caps: 'text-sm! leading-normal! font-medium! tracking-[0.08em]! uppercase!',
  small: 'text-[0.8125rem] hover:underline',
  /** `!`: an imported theme's own `a { color: inherit }` sits outside Tailwind's layers. */
  link: 'text-(--muted-foreground)! no-underline transition-colors hover:text-(--foreground)!',
  dots: "gap-y-2 [&>li+li]:before:mx-3 [&>li+li]:before:text-(--muted-foreground) [&>li+li]:before:content-['·'/'']",
  /** A quiet heading as typed, over links in almost the full text colour. */
  brightHeading:
    'text-xs! leading-normal! font-semibold! tracking-[0.08em]! text-[color-mix(in_srgb,var(--muted-foreground)_75%,var(--background))]!',
  brightTitle: 'flex min-h-11 items-center',
  bright:
    'inline-block text-[0.9375rem] text-(--foreground)! no-underline opacity-[0.86] transition-[color,opacity,translate] hover:text-(--primary)! hover:opacity-100 motion-safe:hover:translate-x-[0.1875rem]',
  tall: 'max-md:inline-flex max-md:min-h-11 max-md:items-center',
  /** A bigger target for a finger. */
  foldedLink: 'max-md:inline-block max-md:py-1.5 max-md:leading-normal',
  /** The phone's heading: a line above, a chevron that turns when the links are open. */
  foldButton:
    'flex w-full cursor-pointer items-center justify-between gap-2 border-0! border-t! border-solid! border-(--border)! bg-transparent! px-0! py-2! text-start font-(family-name:--font-heading)! md:hidden',
  foldChevron: 'shrink-0 motion-safe:transition-transform',
}
