'use client'

import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  type CustomizeDoc,
  FOOTER_ZONE,
  HEADER_ZONE,
  MAIN_ZONE,
  zoneSections,
} from './customize-doc'
import { type LayerSearch, searchLayers } from './customize-layer-search'
import { liquidBlockRows, liquidBlockTypes } from './customize-liquid-tree'
import { useCustomizePuck } from './customize-puck'
import { withAllProducts } from './customize-row-detail'
import { storeItemName, useStoreMenus } from './customize-store-menus'
import { useImportedTheme } from './customize-theme-context'

/** What the Layers search keeps of the whole page, following edits; null with nothing typed. */
export function useLayerSearchOf(query: string): LayerSearch | null {
  const array = useCopy(customizeContent.array)
  const tree = useCopy(customizeContent.tree)
  const stored = useStoreMenus()
  const imported = useImportedTheme()
  const components = useCustomizePuck((s) => s.config.components)
  // With nothing typed an edit must not redraw the panel: the page is read only while searching.
  const searching = query.trim() !== ''
  const data = useCustomizePuck((s) => (searching ? s.appState.data : null))
  if (!data) return null
  const doc = data as unknown as CustomizeDoc
  return searchLayers(
    [HEADER_ZONE, MAIN_ZONE, FOOTER_ZONE].flatMap((zone) => zoneSections(doc, zone)),
    query,
    {
      labelOf: (type) => components[type]?.label ?? type,
      fieldsOf: (type) => components[type]?.fields as Record<string, unknown> | undefined,
      menus: stored?.menus,
      collections: withAllProducts(stored?.collections, tree.allProducts),
      itemFallback: array.itemFallback,
      itemName: (type) => (list, item) => storeItemName(stored, type, list, item),
    },
    ({ props }) => {
      const schema =
        typeof props.sectionType === 'string' ? imported?.schemas[props.sectionType] : undefined
      return schema && imported ? liquidBlockRows(props, liquidBlockTypes(schema, imported)) : []
    },
  )
}
