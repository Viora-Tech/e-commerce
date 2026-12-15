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
  /** A bigger target for a finger. */
  foldedLink: 'max-md:inline-block max-md:py-1.5 max-md:leading-normal',
  /** The phone's heading: a line above, a chevron that turns when the links are open. */
  foldButton:
    'flex w-full cursor-pointer items-center justify-between gap-2 border-0! border-t! border-solid! border-(--border)! bg-transparent! px-0! py-2! text-start font-(family-name:--font-heading)! md:hidden',
  foldChevron: 'shrink-0 motion-safe:transition-transform',
}
