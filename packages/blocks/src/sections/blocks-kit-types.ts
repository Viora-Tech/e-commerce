/**
 * The Blocks kit's block types (`./blocks-kit.tsx`), with no imports, so the Blocks theme's
 * group slots (`BLOCKS_IN_GROUPS`) and the theme pack can list them without an import cycle.
 */
export const BLOCKS_KIT_SECTIONS = ['KitVideo', 'KitCountdown'] as const
export type BlocksKitSection = (typeof BLOCKS_KIT_SECTIONS)[number]
