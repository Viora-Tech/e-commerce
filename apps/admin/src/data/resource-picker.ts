/** The shared "Browse" picker dialog (products, collections, customers, segments). */
export const resourcePickerContent = {
  loading: 'Loading',
  failed: 'Could not load the list',
  retry: 'Try again',
  selectPage: 'Select all shown',
  selectedCount: (n: number) => `${n} selected`,
  /** Some products picked with only some variants: "2 selected · 3 variants". */
  selectedWithVariants: (n: number, variants: number) =>
    `${n} selected · ${variants === 1 ? '1 variant' : `${variants} variants`}`,
  variantCount: (n: number) => `${n} ${n === 1 ? 'variant' : 'variants'}`,
  expand: 'Show variants',
  collapse: 'Hide variants',
  clear: 'Clear',
  cancel: 'Cancel',
  done: 'Done',
  oneKind: 'Picking here replaces what you picked on the other tab.',
} as const
