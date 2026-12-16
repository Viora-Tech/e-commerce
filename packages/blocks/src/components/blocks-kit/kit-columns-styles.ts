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
}

/** Three and four are always equal. */
export const COLUMNS_COUNT: Record<number, string> = {
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-2 lg:grid-cols-4',
}
