/**
 * Class strings of the Blocks header's fuller looks: the rounded bar that squares off when it
 * sticks, the menu row with its full-width panels, the search panel and the phone drawer's
 * sub-menus. Kept whole here so Tailwind finds them (`*-styles.ts` is scanned). `!` where an
 * imported theme's own rules sit outside Tailwind's layers. Pure.
 */
import { FLOAT } from './blocks-header-float-styles'

/**
 * The bar as the top of the page's sheet: rounded top corners at rest; once it sticks they
 * square off, a shadow falls and the line under it bends down into both corners.
 */
export const HEADER_CREST =
  'rounded-t-[clamp(1rem,1.578vw,1.875rem)] data-scrolled:rounded-t-none data-scrolled:shadow-[0_0.375rem_1.25rem_color-mix(in_srgb,var(--foreground)_12%,transparent)] motion-safe:transition-[border-radius,box-shadow] motion-safe:duration-[360ms]'
/** The line under the bar. Two quarter rings and a straight piece, all one hairline wide. */
export const HEADER_LIP =
  'pointer-events-none absolute inset-x-0 top-full h-[clamp(1rem,1.578vw,1.875rem)] [--bk-line:color-mix(in_srgb,var(--foreground)_18%,transparent)] [--bk-lip:0rem] in-data-scrolled:[--bk-lip:clamp(1rem,1.578vw,1.875rem)] motion-safe:transition-[--bk-lip] motion-safe:duration-[440ms] motion-safe:delay-75 [background:radial-gradient(circle_var(--bk-lip)_at_100%_100%,transparent_0_calc(var(--bk-lip)-0.0625rem),var(--bk-line)_calc(var(--bk-lip)-0.0625rem)_var(--bk-lip),var(--background)_var(--bk-lip))_left_top/var(--bk-lip)_100%_no-repeat,radial-gradient(circle_var(--bk-lip)_at_0_100%,transparent_0_calc(var(--bk-lip)-0.0625rem),var(--bk-line)_calc(var(--bk-lip)-0.0625rem)_var(--bk-lip),var(--background)_var(--bk-lip))_right_top/var(--bk-lip)_100%_no-repeat,linear-gradient(var(--bk-line),var(--bk-line))_center_top/calc(100%-var(--bk-lip)*2)_0.0625rem_no-repeat]'

/** A round header button whose glyph turns the page's colour on a filled ground. */
export const HEADER_BUTTON = `relative inline-flex size-9 shrink-0 cursor-pointer list-none items-center justify-center rounded-full border-0! bg-transparent! p-0! text-(--foreground)! no-underline transition-colors hover:bg-(--foreground)! hover:text-(--background)! aria-expanded:bg-(--foreground)! aria-expanded:text-(--background)! [&::-webkit-details-marker]:hidden ${FLOAT.button}`

/** Words whose underline draws in from the left when their link is pointed at. */
const DRAWN =
  'relative after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:scale-x-0 after:bg-current motion-safe:after:transition-transform motion-safe:after:duration-[400ms] group-hover/link:after:scale-x-100 group-focus-visible/link:after:scale-x-100'

export const BAR = {
  /** Not positioned: a panel spreads across the whole bar, not just the row. */
  list: 'm-0 flex list-none items-center gap-10 p-0',
  /** No width of its own: only where the moving line measures from. */
  start: 'relative -mr-10! w-0 self-stretch',
  link: `m-0 inline-flex min-h-10 cursor-pointer items-center gap-1 border-0! bg-transparent! px-0! py-2! text-[0.9375rem]! leading-normal font-bold! tracking-[0.05em]! whitespace-nowrap text-(--foreground)! uppercase! no-underline opacity-65 transition-opacity hover:opacity-100 aria-expanded:opacity-100 ${FLOAT.link}`,
  chevron: 'motion-safe:transition-transform motion-safe:duration-300',
  /** One lit line that slides to the item pointed at. */
  indicator:
    'pointer-events-none absolute bottom-[-0.125rem] left-0 h-0.5 w-0 rounded-full bg-(--primary) opacity-0 shadow-[0_0_0.5rem_color-mix(in_srgb,var(--primary)_70%,transparent)] [&.is-on]:opacity-100 motion-safe:transition-[transform,width,opacity] motion-safe:duration-[450ms] motion-safe:ease-[cubic-bezier(0.34,1.3,0.64,1)] [&.is-snap]:transition-none',
  /** Opens by height from under the bar; the strip above it keeps the pointer inside the menu. */
  panel: `absolute inset-x-0 top-full z-20 grid grid-rows-[0fr] border-0 border-b border-solid border-(--border) bg-(--background) opacity-0 shadow-[0_0.75rem_1.5rem_rgb(0_0_0/8%)] invisible before:absolute before:inset-x-0 before:bottom-full before:hidden before:h-6 before:content-[''] motion-safe:transition-[grid-template-rows,opacity,visibility] motion-safe:duration-[460ms] data-open:visible motion-safe:data-open:transition-[grid-template-rows,opacity] data-open:grid-rows-[1fr] data-open:opacity-100 data-open:before:block ${FLOAT.panel}`,
  panelClip: `min-h-0 overflow-hidden ${FLOAT.panelClip}`,
  panelInner: `flex gap-12 py-12 ${FLOAT.panelInner}`,
  links: 'flex min-w-0 flex-1 flex-col',
  linksBeside: 'flex min-w-0 shrink basis-2/5 flex-col',
  rows: 'm-0 flex list-none flex-col p-0 [&>li+li]:border-t [&>li+li]:border-solid [&>li+li]:border-(--border)',
  rowsWide:
    'm-0 grid list-none grid-cols-3 gap-x-6 p-0 [&>li]:border-b [&>li]:border-solid [&>li]:border-(--border)',
  row: `group/link flex min-h-11 items-center justify-between gap-3 border-l-2 border-solid border-transparent pl-3 text-base font-medium no-underline transition-colors hover:border-(--primary) hover:text-(--foreground)! [&>svg]:shrink-0 [&>svg]:-rotate-90 motion-safe:[&>svg]:transition-transform motion-safe:[&>svg]:duration-[400ms] motion-safe:hover:[&>svg]:rotate-0 ${FLOAT.row}`,
  rowQuiet: 'text-(--muted-foreground)!',
  groups: 'm-0 grid list-none grid-cols-3 gap-x-12 gap-y-8 p-0',
  groupHead: 'text-(--foreground)! font-semibold',
  subs: 'm-0 flex list-none flex-col gap-3 pt-0 pr-0 pb-3! pl-3!',
  sub: 'text-[0.9375rem] leading-6 text-(--muted-foreground)! no-underline hover:text-(--foreground)! hover:underline',
  all: `group/link mt-auto! flex items-center justify-between gap-4 border-0 border-t border-solid border-(--border) pt-6 font-(family-name:--font-heading) text-xl font-medium text-(--foreground)! no-underline motion-safe:[&>svg]:transition-transform motion-safe:[&>svg]:duration-[400ms] motion-safe:hover:[&>svg]:rotate-90 ${FLOAT.all}`,
  drawn: DRAWN,
}

export const PREVIEW = {
  zone: 'flex min-w-0 shrink basis-3/5 flex-col gap-4',
  more: 'group/link inline-flex items-center gap-2 self-end text-[0.8125rem] font-medium text-(--muted-foreground)! no-underline hover:text-(--foreground)! motion-safe:[&>svg]:transition-transform motion-safe:hover:[&>svg]:rotate-90',
  grid: `m-0 grid list-none grid-cols-3 gap-6 p-0 ${FLOAT.previewGrid}`,
  tile: 'group/tile flex min-w-0 flex-col gap-2 text-(--foreground)! no-underline',
  media: `grid aspect-square place-items-center overflow-hidden rounded-(--radius) bg-(--color-card-media,var(--muted)) p-[8%] [&>img]:size-full [&>img]:object-contain [&>img]:mix-blend-multiply motion-safe:[&>img]:transition-transform motion-safe:[&>img]:duration-500 group-hover/tile:[&>img]:scale-[1.04] ${FLOAT.previewMedia}`,
  title: 'truncate text-sm font-medium',
  price: 'flex min-h-6 flex-wrap items-center gap-2 text-[0.8125rem] font-bold',
  was: 'text-xs font-normal text-(--muted-foreground) line-through',
  off: 'rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] px-2 py-0.5 text-[0.6875rem] font-bold text-(--primary)',
  waiting: 'motion-safe:animate-pulse',
}

export const SEARCH_PANEL = {
  dialog: `mx-auto! mt-10! mb-0! max-h-[calc(100dvh-5rem)] w-[calc(100%-4rem)] max-w-[90rem] overflow-hidden rounded-[calc(var(--radius)*2)] border-0 bg-(--background) p-0 text-(--foreground) shadow-[0_1.5rem_4rem_rgb(0_0_0/18%)] backdrop:bg-black/40 open:flex open:flex-col max-md:mt-6! max-md:w-[calc(100%-2rem)] motion-safe:transition-[opacity,scale,translate] motion-safe:duration-300 starting:-translate-y-2 starting:scale-[0.98] starting:opacity-0 ${FLOAT.search}`,
  form: 'relative flex shrink-0 items-center gap-3 border-0 border-b border-solid border-(--border) pt-8 pr-16 pb-6 pl-8 max-md:pl-5',
  input:
    'h-auto! min-w-0 flex-1 border-0! bg-transparent! p-0! text-xl! text-(--foreground)! shadow-none! outline-none! placeholder:text-(--muted-foreground)',
  close: `absolute! top-4 right-4 size-10! shadow-[inset_0_0_0_0.0625rem_var(--border)]! ${FLOAT.close}`,
  body: 'min-h-0 overflow-y-auto p-8 max-md:p-5',
  columns:
    'grid gap-8 md:grid-cols-2 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start',
  words: 'flex flex-col gap-16 max-md:gap-8',
  heading: `m-0! mb-4! font-(family-name:--font-heading) text-sm leading-normal font-medium text-(--foreground) uppercase ${FLOAT.heading}`,
  pills: 'm-0 flex list-none flex-wrap gap-2 p-0',
  pill: 'inline-block rounded-full bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] px-4 py-2 text-sm text-(--foreground)! no-underline transition-colors hover:bg-(--foreground) hover:text-(--background)!',
  rows: 'm-0 flex list-none flex-col gap-4 p-0',
  row: 'flex items-center gap-3 text-(--foreground)! no-underline hover:[&_[data-title]]:underline',
  thumb:
    'size-12 shrink-0 overflow-hidden rounded-[0.25rem] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] [&>img]:size-full [&>img]:object-cover',
  vendor: 'text-[0.6875rem] font-semibold tracking-[0.04em] text-(--muted-foreground) uppercase',
}

export const DROPDOWN = {
  root: 'relative shrink-0',
  panel: `absolute top-[calc(100%+0.75rem)] z-40 grid gap-0.5 rounded-2xl border border-solid border-[color-mix(in_srgb,var(--foreground)_8%,transparent)] bg-(--background) p-2 shadow-[0_1.125rem_3rem_rgb(15_12_28/16%),0_0.125rem_0.375rem_rgb(15_12_28/6%)] motion-safe:animate-[bk-drop-in_180ms_cubic-bezier(0.2,0.8,0.2,1)] ${FLOAT.dropdown}`,
  left: 'left-0',
  right: 'right-0',
  row: 'm-0! flex min-h-[2.625rem] w-full cursor-pointer items-center gap-3 rounded-[0.625rem]! border-0! bg-transparent! px-3! py-0! text-start text-sm! leading-normal! font-medium! text-(--foreground)! no-underline! hover:bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)]!',
  glyph: 'inline-flex shrink-0 text-(--muted-foreground)',
  line: 'mx-1! my-1.5! h-px bg-(--border)',
  /** Filled in by the wishlist script, which also shows it; `hidden` until then. */
  count:
    'ms-auto! min-w-[1.375rem] rounded-full bg-(--primary) px-1.5 py-1.5 text-center text-[0.6875rem] leading-none font-bold text-(--primary-foreground) tabular-nums',
  dot: 'absolute top-2 right-2 size-2 overflow-hidden rounded-full bg-(--primary) text-[0rem] shadow-[0_0_0_0.125rem_var(--background)]',
}

export const CART_COUNT =
  'absolute top-0.5 right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-(--primary) px-[0.1875rem] text-[0.625rem] leading-none font-semibold text-(--primary-foreground) empty:hidden'

export const DRAWER = {
  dialog: `fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(22.5rem,88vw)] max-w-none flex-col overflow-y-auto border-0 bg-(--background) p-4 text-(--foreground) backdrop:bg-black/40 open:flex motion-safe:transition-[translate] motion-safe:duration-300 starting:-translate-x-full ${FLOAT.drawer}`,
  head: `mb-1! flex items-center justify-between gap-3 border-0 border-b border-solid border-(--border) pb-4 ${FLOAT.drawerHead}`,
  foot: 'mt-auto! flex flex-col gap-4 border-0 border-t border-solid border-(--border) pt-4',
  row: 'm-0 flex w-full cursor-pointer list-none items-center justify-between border-0 bg-transparent py-4 text-base font-medium text-(--foreground)! no-underline [&::-webkit-details-marker]:hidden [&>svg]:shrink-0 motion-safe:[&>svg]:transition-transform',
  list: 'm-0 flex list-none flex-col p-0 [&>li]:border-0 [&>li]:border-b [&>li]:border-solid [&>li]:border-(--border)',
  subs: 'm-0 flex list-none flex-col gap-3 pt-0 pr-0 pb-4! pl-3!',
  sub: `text-sm leading-6 text-(--muted-foreground)! no-underline hover:text-(--foreground)! ${FLOAT.drawerSub}`,
}

/** The two halves of the light and dark row; the page's mode picks one. */
export const MODE_LABEL = {
  onDark:
    'hidden items-center gap-3 [:root[data-theme=dark]_&]:flex [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:flex',
  onLight:
    'flex items-center gap-3 [:root[data-theme=dark]_&]:hidden [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:hidden',
}
