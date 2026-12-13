/**
 * SOURCE OF TRUTH: the Waimers look on the Blocks theme's groups and blocks. WHAT the Blocks
 * tokens for Waimers (Archivo headings, Figtree body, 8px corners, colours from the five Zero
 * Drift colour schemes) and the scheme list a Waimers section picks from. WHY the native Waimers
 * sections are the shared Blocks pieces with Waimers tokens, not their own components: one
 * setting restyles all of them, and every section can still wear White, Night, Charcoal, Purple
 * or Mist like the Shopify theme's `color_scheme`. Pure.
 */
import type { BlocksTokens } from './blocks-tokens'
import { defaultTheme } from './schema'

/** Waimers' Blocks tokens: the Mist page, purple buttons, colours from the section's scheme. */
export const WAIMERS_BLOCKS_TOKENS: BlocksTokens = {
  base: '#F3F3F3',
  accent: '#6C3BAA',
  border: '#E5E5E5',
  borderWidth: 1,
  radius: 8,
  headingFont: 'archivo',
  bodyFont: 'figtree',
  useSchemes: true,
}

/** The five Zero Drift schemes (`scheme-1` White … `scheme-5` Mist), as `{ id, name }`. */
export const WAIMERS_SCHEMES: readonly { id: string; name: string }[] = defaultTheme.schemes.map(
  ({ id, name }) => ({ id, name }),
)
