/**
 * Class strings for the second look of the collection and search blocks: the name in a tall lit
 * panel, filters in a card that stays in view, a sort menu, soft chips and square page buttons.
 * Chosen per block (`look`), so a listing saved without it keeps `blocks-browse-styles.ts`.
 * On the theme tokens; `!` where the storefront's base styles sit outside Tailwind's layers. Pure.
 */
import { FILTERS } from './blocks-browse-styles'
import { SURFACE } from './blocks-look-styles'

const STRONG = 'border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]!'
const SOFT = 'bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]!'
const LINE = 'border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid!'
/** A small quiet button: the Filters button, Apply, Clear all. */
export const QUIET_SMALL = `inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-(--radius)! ${LINE} ${STRONG} ${SOFT} px-4! text-sm! font-semibold! whitespace-nowrap text-(--foreground)! no-underline transition-[background-color,scale] hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97]`

/** The name wraps inside the panel, never cut; the count goes under a name that needs the line. */
export const BANNER_PANEL = {
  root: `${SURFACE.panel} flex min-h-[8.5rem] w-full flex-wrap items-end justify-between gap-x-6 gap-y-3 overflow-hidden bg-[radial-gradient(55%_140%_at_92%_0%,color-mix(in_srgb,var(--primary)_16%,transparent),transparent_70%),radial-gradient(40%_90%_at_0%_100%,color-mix(in_srgb,var(--primary)_16%,transparent),transparent_70%)] p-[clamp(1.25rem,3vw,3rem)] md:min-h-[clamp(10rem,20vw,17rem)]`,
  words: 'flex max-w-full min-w-0 flex-col gap-3',
  title:
    'm-0! max-w-full font-(family-name:--font-heading)! text-[clamp(2.5rem,1.5rem+5vw,6.5rem)]! leading-[1.12]! font-bold! tracking-[-0.04em]! text-(--foreground)! normal-case! wrap-anywhere',
  text: 'max-w-[45rem] text-base leading-relaxed text-(--muted-foreground) [&_p]:m-0 [&_p+p]:mt-2',
  count: `m-0 shrink-0 rounded-[calc(var(--radius)*0.85)] ${LINE} ${STRONG} ${SOFT} px-3 py-1.5 text-[0.8125rem] leading-normal font-medium whitespace-nowrap text-(--muted-foreground)`,
}

const MENU_PANEL = `rounded-[calc(var(--radius)*1.15)] ${LINE} ${STRONG} bg-[color-mix(in_srgb,var(--foreground)_3%,var(--muted))] p-1 shadow-[0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.35)]`

export const SORT_MENU = {
  root: 'group/sort relative max-w-full',
  button: `flex min-h-11 max-w-full cursor-pointer list-none items-center gap-2 rounded-(--radius) ${LINE} ${STRONG} bg-(--muted) px-3 text-sm whitespace-nowrap text-(--foreground) [&::-webkit-details-marker]:hidden`,
  label: 'text-(--muted-foreground)',
  value: 'truncate font-medium',
  chevron:
    'shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open/sort:rotate-180',
  // Opens from the button's left; from its right where it would run off the page (`data-end`).
  list: `absolute top-[calc(100%+0.5rem)] left-0 z-20 m-0 w-max max-w-[calc(100vw-2rem)] min-w-full origin-top list-none group-data-end/sort:right-0 group-data-end/sort:left-auto motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-(--ease-out) starting:scale-[0.97] starting:opacity-0 ${MENU_PANEL}`,
  row: 'flex min-h-10 items-center justify-between gap-4 rounded-[calc(var(--radius)*0.85)] px-3 text-sm whitespace-nowrap text-(--foreground)! no-underline hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] hover:text-(--primary)! aria-[current=true]:font-medium',
}

/** The filter form's parts in the card and in its sheet; the rest as the plain one. */
export const FILTERS_CARD: typeof FILTERS = {
  ...FILTERS,
  phoneButton: QUIET_SMALL,
  sheet:
    'fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-(--background) p-0 text-(--foreground) backdrop:bg-black/60',
  drawer: 'md:mr-auto! md:w-[24rem]!',
  sheetBody: 'flex flex-col px-5',
  close:
    'inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-0! bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! text-(--foreground)',
  group:
    'group/fold border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-2 last-of-type:border-b-0!',
  summary:
    'flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-(--foreground) [&::-webkit-details-marker]:hidden',
  values: 'flex flex-col gap-1 pt-1 pb-2',
  check:
    'flex min-h-9 cursor-pointer items-center gap-3 py-1 text-sm text-(--foreground) hover:text-(--primary)',
  box: 'm-0 size-4 shrink-0 accent-(--button,var(--primary))',
  countNum: 'ml-auto! text-sm text-(--muted-foreground)',
  priceInput:
    'h-11 w-full min-w-0 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)',
  apply: `mt-2 w-full ${QUIET_SMALL}`,
  heading: 'm-0! text-base! leading-[1.1]! font-bold! tracking-[-0.01em]! text-(--foreground)!',
}

export const FILTER_CARD = {
  // As tall as the window under the pinned header at most; a longer list scrolls inside it.
  root: `${SURFACE.card} w-full overflow-y-auto overscroll-y-contain px-[1.125rem] py-4 [scrollbar-width:thin] lg:max-h-[calc(100svh-var(--header-sticky-height,4.75rem)-2.5rem)]`,
  head: 'flex items-center justify-between gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pb-3',
  clear:
    'text-sm text-(--muted-foreground)! underline underline-offset-4 hover:text-(--foreground)!',
  chevron:
    'shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open/fold:rotate-180',
  // In the sheet, Apply stays at the bottom of the screen.
  applySheet:
    'sticky bottom-0 bg-(--background) pt-1 pb-[calc(1rem+env(safe-area-inset-bottom,0rem))]',
}

export const CHIPS_SOFT = {
  root: 'm-0 flex min-w-0 list-none flex-wrap items-center gap-2 p-0',
  chip: `inline-flex min-h-8 items-center gap-2 rounded-(--radius) ${LINE} border-(--border) bg-(--muted) px-3 text-sm text-(--foreground)! no-underline hover:border-(--foreground)!`,
  clear: `inline-flex min-h-8 items-center ${FILTER_CARD.clear}`,
}

const SQUARE =
  'inline-flex size-11 items-center justify-center rounded-(--radius) text-sm font-medium no-underline'
export const PAGES_SQUARE = {
  root: 'flex w-full flex-wrap items-center justify-center gap-1 pt-4',
  page: `${SQUARE} text-(--foreground)! hover:bg-(--muted)`,
  current: `${SQUARE} bg-(--foreground) text-(--background)!`,
  edge: `${SQUARE} ${LINE} border-(--border) text-(--foreground)! hover:border-(--foreground)!`,
  gap: `${SQUARE} text-(--muted-foreground)`,
}

/** An Empty state's other boxes: a full line round it, no box, or the dashed one left aligned. */
export const EMPTY_BOX = {
  dashed:
    'rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-dashed border-(--border) p-8',
  solid:
    'rounded-[calc(var(--radius)*1.35)] border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) p-8',
  none: '',
}

export const SEARCH_FIELD = {
  form: 'flex w-full items-center gap-2',
  field: `flex h-12 min-w-0 flex-1 items-center gap-2 rounded-(--radius) ${LINE} border-(--border) bg-(--background) px-3.5 text-(--muted-foreground) focus-within:border-(--foreground)! focus-within:ring-2 focus-within:ring-(--ring)`,
  input:
    'h-full w-full min-w-0 border-0! bg-transparent! p-0! text-base! text-(--foreground)! shadow-none! outline-none! placeholder:text-(--muted-foreground)',
}
