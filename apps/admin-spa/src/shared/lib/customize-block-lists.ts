import { createContext, useContext } from 'react'

/**
 * Whether a list field is drawn in a section's own settings (the right panel with the section
 * selected), where its items are blocks in Layers instead (Shopify's sections/blocks model): the
 * panel then keeps only "Use store content" (or the linked-list panel), not the item cards.
 * Provided by `InspectorFields`; a block's own panel and nested lists leave it off.
 */
const BlockListsContext = createContext(false)

export const BlockListsProvider = BlockListsContext.Provider

export function useListsAsBlocks(): boolean {
  return useContext(BlockListsContext)
}
