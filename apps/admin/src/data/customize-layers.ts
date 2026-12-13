/**
 * Copy for the theme editor's Layers tree that the older `customizeContent.tree` does not carry:
 * the nesting limit on "Add block", add and paste.
 * Hindi overlay: `data/hi/customize-layers.ts`.
 */
export const customizeLayersContent = {
  nesting: {
    /** The greyed "Add block" tooltip at the deepest level, as Shopify words it. */
    limit: (max: number) => `Blocks can be nested up to ${max} levels`,
    /** A paste or add that would go past the limit. */
    tooDeep: (max: number) => `This would nest blocks deeper than ${max} levels`,
  },
}
