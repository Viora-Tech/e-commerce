/**
 * Copy for the Blocks theme's collection and search page blocks
 * (`sections/blocks-theme-browse.tsx`): settings labels, what the listing says to shoppers and
 * the words a new section starts with. Plain words; no dashes.
 */
export const blocksBrowseContent = {
  fields: {
    showTitle: 'Show title',
    showDescription: 'Show description',
    showImage: 'Show image',
    showCount: 'Show product count',
    columns: 'Columns',
    phoneColumns: 'Columns on phone',
    gap: 'Gap',
    style: 'Style',
    numbers: 'Page numbers',
    button: 'Load more button',
    heading: 'Heading',
    text: 'Text',
    buttonLabel: 'Button label',
    buttonLink: 'Button link',
    card: 'Card',
    placeholder: 'Placeholder',
    sticky: 'Stick while scrolling',
  },
  ui: {
    filters: 'Filters',
    filter: 'Filter',
    apply: 'Apply',
    clearAll: 'Clear all',
    close: 'Close',
    sortBy: 'Sort by',
    from: 'From',
    to: 'To',
    priceUpTo: (max: string) => `The highest price is ${max}`,
    count: (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`,
    results: (n: number, q: string) => `${n} ${n === 1 ? 'result' : 'results'} for “${q}”`,
    corrected: (q: string) => `Showing results for “${q}”`,
    remove: (label: string) => `Remove filter ${label}`,
    previous: 'Previous',
    next: 'Next',
    page: (n: number) => `Page ${n}`,
    loadMore: 'Load more',
    pageOf: (page: number, pages: number) => `Page ${page} of ${pages}`,
    search: 'Search',
    searchPlaceholder: 'Search products',
  },
  defaults: {
    emptyHeading: 'No products here yet',
    emptyText: '<p>Try another filter, or have a look at everything we stock.</p>',
    emptyButton: 'Shop all',
    searchHeading: 'Search',
  },
  hints: {
    noListing: 'Shown on collection and search pages. Open a collection to see it here.',
    empty: 'Shown when there is nothing to list: no products, or an empty cart.',
  },
}
