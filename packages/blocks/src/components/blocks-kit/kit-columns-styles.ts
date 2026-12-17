/**
 * The Columns block (`KitColumns`): the class strings, kept whole here so Tailwind finds them
 * (`*-styles.ts` is scanned). A phone stacks the columns or puts them in one sideways row; four
 * columns sit two by two on a tablet.
 */
export const COLUMNS = {
  base: 'grid w-full gap-(--kit-gap) [&>*]:min-w-0',
  stack: 'max-md:grid-cols-1',
  scroll:
    'max-md:flex max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0 max-md:[&>*]:basis-[80%] max-md:[&>*]:snap-start',
}

/** Two columns by ratio. */
export const COLUMNS_RATIO: Record<string, string> = {
  '1:1': 'md:grid-cols-2',
  '2:1': 'md:grid-cols-[2fr_1fr]',
  '1:2': 'md:grid-cols-[1fr_2fr]',
  /** Pictures at 60 per cent that stay in view beside a buy box; side by side from 61.875rem. */
  product:
    'max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[60%_minmax(0,1fr)] min-[61.875rem]:items-start min-[61.875rem]:[&>*:first-child]:sticky min-[61.875rem]:[&>*:first-child]:top-[calc(var(--header-sticky-height,4.75rem)+1rem)]',
  /** A cart's lines beside its summary, 3 to 2, side by side from 61.875rem. */
  cart: 'max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[minmax(0,3fr)_minmax(18.75rem,2fr)] items-start',
  /**
   * Filters that stay in view beside a listing, side by side from 64rem. A listing with no
   * filters has the whole width.
   */
  filters:
    'max-lg:grid-cols-1! lg:items-start lg:has-[>*:first-child_[data-slot=filters]]:grid-cols-[17rem_minmax(0,1fr)] lg:[&>*:first-child]:sticky lg:[&>*:first-child]:top-[calc(var(--header-sticky-height,4.75rem)+0.25rem)] [&>*:first-child:not(:has([data-slot=filters]))]:hidden',
}

/** Three and four are always equal. */
export const COLUMNS_COUNT: Record<number, string> = {
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-2 lg:grid-cols-4',
}
