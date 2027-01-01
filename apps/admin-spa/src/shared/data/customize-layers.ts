/**
 * Copy for the theme editor's Layers tree that the older `customizeContent.tree` does not carry:
 * the search's count, the nesting limit on "Add block", add and paste, and the block picker's preview pane.
 * Hindi overlay: `data/hi/customize-layers.ts`.
 */
export const customizeLayersContent = {
  rows: {
    /** Read out for a section's row (frame 78). */
    place: (name: string, at: number, of: number) => `${name}, section ${at} of ${of}`,
  },
  /** The line under a filtered tree (frame 71). */
  search: {
    matches: (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`,
  },
  nesting: {
    /** The greyed "Add block" tooltip at the deepest level, as Shopify words it. */
    limit: (max: number) => `Blocks can be nested up to ${max} levels`,
    /** A paste or add that would go past the limit. */
    tooDeep: (max: number) => `This would nest blocks deeper than ${max} levels`,
  },
  /** The block picker's preview pane (Shopify's): the block alone, or this. */
  blockPreview: {
    none: 'No preview available',
    hint: 'Point at a block to see it here.',
  },
}
