import type { TemplateSection } from '@commerce/core/theme'
import { createContext, useContext } from 'react'
import { sectionName } from './customize-insert'
import { type ItemNameOf, itemBlockRows } from './customize-item-blocks'
import { rowDetail, slideRow, wordsAsName } from './customize-row-detail'
import { slotZones } from './customize-slots'

/**
 * SOURCE OF TRUTH KEYWORDS: find in the sections list, Layers search, filter layers
 * WHAT: which Layers rows a search keeps: every section, nested block and list item whose shown
 * name holds the words, with the rows around it.
 * WHY: the tree and the "2 matches" line must agree on what matched, at any depth.
 */

/** A store's menu or collection, as far as a row's name needs it. */
type Named = readonly { handle: string; title: string }[] | null | undefined

/** What names a row beyond the block itself. */
export type LayerNaming = {
  /** A block type's name in the config. */
  labelOf: (type: string) => string
  fieldsOf: (type: string) => Record<string, unknown> | undefined
  menus: Named
  collections: Named
  /** A list item with no words of its own ("Item 2"). */
  itemFallback: (index: number) => string
  /** A list item named by the store (a footer Menu block's menu). */
  itemName: (type: string) => ItemNameOf
}

/** The name and detail of one Layers row; a section in a group (`depth` 0) shows no detail. */
export function layerName(
  block: TemplateSection,
  label: string,
  index: number,
  depth: number,
  menus: Named,
  collections: Named,
): { name: string; detail: string | null } {
  const name = sectionName(block, label)
  const detail = depth > 0 ? rowDetail(name, block, menus, collections) : null
  return wordsAsName(slideRow(name, block, index, detail), block)
}

export type LayerSearch = {
  /** The words typed, trimmed and in lower case. */
  words: string
  /** The rows whose own name matches: block ids, and `layerItemKey` for list items. */
  hits: ReadonlySet<string>
  /** The rows kept because something inside them matches: shown open, with only those inside. */
  parents: ReadonlySet<string>
}

/** A list item's key in the search: its section's id and its own. */
export const layerItemKey = (sectionId: string, itemId: string) => `${sectionId}/${itemId}`

/** An imported Shopify section's own blocks are named by its schema, not by these fields. */
const LIQUID = 'LiquidSection'

/** What a search of these sections keeps. */
export function searchLayers(
  sections: readonly TemplateSection[],
  query: string,
  naming: LayerNaming,
  liquidRows: (section: TemplateSection) => readonly { id: string; title: string }[] = () => [],
): LayerSearch {
  const words = query.trim().toLowerCase()
  const hits = new Set<string>()
  const parents = new Set<string>()
  const has = (text: string | null | undefined) => Boolean(text?.toLowerCase().includes(words))

  /** Marks the row and what is inside it; true when anything of it matched. */
  const visit = (block: TemplateSection, index: number, depth: number): boolean => {
    const { type, props } = block
    const { name, detail } = layerName(
      block,
      naming.labelOf(type),
      index,
      depth,
      naming.menus,
      naming.collections,
    )
    const own = has(name) || has(detail)
    if (own) hits.add(props.id)
    const fields = naming.fieldsOf(type)
    const rows =
      type === LIQUID
        ? liquidRows(block)
        : itemBlockRows(props, fields, naming.itemFallback, naming.itemName(type))
    let inside = false
    for (const row of rows) {
      if (!has(row.title)) continue
      hits.add(layerItemKey(props.id, row.id))
      inside = true
    }
    for (const zone of slotZones(props, fields as Parameters<typeof slotZones>[1]))
      zone.items.forEach((child, i) => {
        if (visit(child, i, depth + 1)) inside = true
      })
    if (inside) parents.add(props.id)
    return own || inside
  }
  if (words) sections.forEach((section, i) => void visit(section, i, 0))
  return { words, hits, parents }
}

/** Whether the search keeps this block's row. */
export const keepsLayer = (search: LayerSearch, id: string) =>
  search.hits.has(id) || search.parents.has(id)

/** The search running in Layers, for its rows; null while there is none. */
export const LayerSearchContext = createContext<LayerSearch | null>(null)

export const useLayerSearch = () => useContext(LayerSearchContext)
