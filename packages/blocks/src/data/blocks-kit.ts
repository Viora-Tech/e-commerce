/**
 * Copy for the shared Blocks kit (`components/blocks-kit/`, `sections/blocks-kit*.tsx`): the
 * blocks the Waimers conversion adds beside the Blocks theme's own (video, countdown, carousel,
 * tabs, accordion, product loop, reviews, stats, forms, popups) and the colour scheme picker.
 * Plain words for merchants; no dashes.
 */
export const blocksKitContent = {
  scheme: {
    label: 'Colour scheme',
    page: 'Same as the page',
    /** Waimers' five schemes, by id (`WAIMERS_SCHEMES` in core keeps the same names). */
    names: {
      'scheme-1': 'White',
      'scheme-2': 'Night',
      'scheme-3': 'Charcoal',
      'scheme-4': 'Purple',
      'scheme-5': 'Mist',
    } as Record<string, string>,
  },
} as const
