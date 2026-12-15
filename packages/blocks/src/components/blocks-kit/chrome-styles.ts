/**
 * Class strings of the kit blocks made for the pieces around every page (country picker, menu
 * panel). Kept whole here so Tailwind finds them (`*-styles.ts` is scanned). Pure.
 */
export const PICKER = {
  root: 'group/picker relative w-[13rem] max-w-full text-xs text-(--foreground)',
  button:
    'flex h-9 cursor-pointer list-none items-center gap-2 text-start rounded-(--radius) border border-solid border-(--border) bg-(--background) px-3 [&::-webkit-details-marker]:hidden hover:border-(--foreground) [&>svg]:shrink-0 motion-safe:[&>svg]:transition-transform group-open/picker:[&>svg]:rotate-180',
  list: 'absolute left-0 z-20 m-0 flex max-h-[18rem] w-full min-w-max flex-col overflow-y-auto rounded-(--radius) border border-solid border-(--border) bg-(--background) p-1 shadow-[0_0.75rem_1.5rem_color-mix(in_srgb,var(--foreground)_14%,transparent)]',
  up: 'bottom-full mb-1',
  down: 'top-full mt-1',
  row: 'm-0 min-h-9 cursor-pointer rounded-[0.375rem] border-0 bg-transparent px-2 text-start text-xs text-(--foreground) hover:bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] aria-[current=true]:font-bold',
}
