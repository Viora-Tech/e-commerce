/**
 * Class strings for the Blocks theme's collection and search blocks (`blocks-browse-*.tsx`), on
 * the theme tokens. Buttons mark fill and border `!important`: the storefront's base reset of
 * `button` sits outside Tailwind's layers. Kept whole so Tailwind finds them. Pure.
 */

export const BANNER = {
  root: 'flex w-full flex-col gap-4 md:flex-row md:items-end md:justify-between',
  words: 'flex max-w-[45rem] flex-col gap-3',
  title:
    'm-0 font-(family-name:--font-heading) text-3xl font-semibold text-(--foreground) md:text-4xl',
  text: 'text-sm leading-relaxed text-(--muted-foreground) [&_p]:m-0 [&_p+p]:mt-2',
  image:
    'relative aspect-[16/7] w-full overflow-hidden rounded-(--radius) bg-(--muted) md:max-w-[28rem] [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
}

export const COUNT = 'm-0 text-sm text-(--muted-foreground)'

/** The same words as a small heading, over an empty result. */
export const COUNT_LARGE =
  'm-0 text-xl leading-[1.2] font-semibold tracking-[-0.015em] wrap-anywhere text-(--foreground)'

export const SORT = {
  root: 'flex items-center gap-2 text-sm text-(--muted-foreground)',
  select:
    'h-10 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 pr-8 text-sm text-(--foreground)',
}

export const FILTERS = {
  // Sidebar on a computer; on a phone only the Filter button shows and the form opens in a sheet.
  sidebar: 'hidden w-full flex-col md:flex',
  /** The Filter button and the Sort by menu side by side. */
  head: 'flex w-full flex-wrap items-center justify-between gap-3 md:pb-3',
  // The menus in a row over the products, each opening a small panel under its button.
  bar: 'hidden w-full flex-wrap items-center gap-x-4 gap-y-3 md:flex',
  barHeading: 'text-sm font-medium text-(--foreground)',
  menus: 'flex flex-wrap items-center gap-2',
  menu: 'group/menu relative',
  menuButton:
    'flex h-10 cursor-pointer list-none items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-4 text-sm font-medium text-(--foreground) group-open/menu:border-(--foreground) [&::-webkit-details-marker]:hidden',
  menuPanel:
    'absolute top-[calc(100%+0.375rem)] left-0 z-20 group-data-end/menu:right-0 group-data-end/menu:left-auto flex max-h-80 w-64 flex-col gap-2 overflow-y-auto rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) p-4 shadow-lg',
  // The sheet on a computer: a panel down the right side.
  drawer: 'md:mt-0! md:mr-0! md:ml-auto! md:h-dvh! md:w-[24rem]! md:rounded-none!',
  phoneButton:
    'inline-flex h-10 items-center gap-2 rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border)! bg-transparent! px-4 text-sm font-medium text-(--foreground)',
  sheet:
    'fixed inset-0 m-0 mt-auto h-[85dvh] max-h-none w-full max-w-none rounded-t-[calc(var(--radius)*2+0.75rem)] border-0 bg-(--background) p-0 text-(--foreground) backdrop:bg-black/50',
  sheetHead:
    'sticky top-0 z-[1] flex items-center justify-between border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) px-5 py-4',
  sheetBody: 'flex flex-col px-5 pb-6',
  close:
    'inline-flex size-9 items-center justify-center rounded-full border-0! bg-(--muted)! text-(--foreground)',
  group:
    'border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-3',
  summary:
    'flex cursor-pointer list-none items-center justify-between py-1 text-sm font-medium text-(--foreground) [&::-webkit-details-marker]:hidden',
  values: 'flex flex-col gap-2 pt-3',
  check: 'flex cursor-pointer items-center gap-3 text-sm text-(--foreground)',
  box: 'size-4 accent-(--foreground)',
  swatch:
    'size-4 shrink-0 rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border)',
  countNum: 'ml-auto text-xs text-(--muted-foreground)',
  price: 'flex items-center gap-2',
  priceInput:
    'h-10 w-full min-w-0 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)',
  apply:
    'mt-4 inline-flex h-10 w-full items-center justify-center rounded-(--radius)! border-0! bg-(--primary)! text-sm font-medium text-(--primary-foreground)!',
  heading: 'm-0! pb-2 text-base! font-semibold! text-(--foreground)',
}

/**
 * On a page section holding filters in a row or behind a button (`data-filters-wide`): the group
 * beside the products goes above them at full width, whatever the saved groups say.
 */
export const FILTERS_WIDE =
  '[&_:has([data-filters-wide]):has([data-slot=results-grid])]:flex-col! [&_:has([data-filters-wide]):has([data-slot=results-grid])]:items-stretch! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:max-w-none! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:w-full!'

export const CHIPS = {
  root: 'm-0 flex list-none flex-wrap items-center gap-2 p-0',
  chip: 'inline-flex h-8 items-center gap-2 rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-3 text-xs text-(--foreground) no-underline hover:border-(--foreground)',
  clear: 'text-xs text-(--muted-foreground) underline underline-offset-4',
}

export const PAGES = {
  root: 'flex w-full items-center justify-center gap-1 pt-4',
  page: 'inline-flex size-10 items-center justify-center rounded-(--radius) text-sm text-(--foreground) no-underline hover:bg-(--muted)',
  current:
    'inline-flex size-10 items-center justify-center rounded-(--radius) bg-(--foreground) text-sm font-medium text-(--background)',
  edge: 'inline-flex h-10 items-center px-3 text-sm text-(--foreground) no-underline hover:underline',
  gap: 'inline-flex size-10 items-center justify-center text-sm text-(--muted-foreground)',
  status: 'text-xs text-(--muted-foreground)',
}

export const EMPTY = {
  root: 'flex w-full flex-col items-center gap-4 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-dashed border-(--border) px-6 py-16 text-center',
}

export const SEARCH_BOX = {
  form: 'flex w-full max-w-[40rem] items-center gap-2',
  input:
    'h-11 w-full min-w-0 rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--input)! bg-transparent! px-4 text-sm text-(--foreground) placeholder:text-(--muted-foreground)',
}

export const PREDICTIVE = {
  root: 'relative w-full min-w-[12rem]',
  form: 'flex w-full items-center gap-2',
  field:
    'flex h-10 w-full min-w-0 items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) px-3 text-(--muted-foreground) focus-within:border-(--foreground)',
  input:
    'h-full w-full min-w-0 border-0! bg-transparent! p-0 text-sm text-(--foreground) outline-none placeholder:text-(--muted-foreground) [&::-webkit-search-cancel-button]:hidden',
  panel:
    'absolute inset-x-0 top-[calc(100%+0.5rem)] z-50 flex max-h-[70dvh] flex-col overflow-y-auto rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) p-2 shadow-lg',
  heading: 'px-2 pt-1 pb-2 text-xs font-medium text-(--muted-foreground) uppercase tracking-wide',
  item: 'flex items-center gap-3 rounded-[calc(var(--radius)/2)] p-2 text-(--foreground) no-underline hover:bg-(--muted) focus-visible:bg-(--muted) focus-visible:outline-none',
  thumb:
    'relative size-12 shrink-0 overflow-hidden rounded-[calc(var(--radius)/2)] bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
  name: 'line-clamp-1 text-sm font-medium',
  meta: 'text-xs text-(--muted-foreground)',
  all: 'mt-1 rounded-[calc(var(--radius)/2)] p-2 text-sm font-medium text-(--foreground) underline-offset-4 hover:underline',
  empty: 'p-2 text-sm text-(--muted-foreground)',
}
