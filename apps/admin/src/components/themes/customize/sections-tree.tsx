'use client'

import { cn } from '@commerce/ui/lib/utils'
import { type ReactNode, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_META } from '@/lib/customize-chrome'
import { FOOTER_ZONE, HEADER_ZONE, MAIN_ZONE } from '@/lib/customize-doc'
import { handleLayerKeys } from '@/lib/customize-layer-keys'
import { LayerSearchContext } from '@/lib/customize-layer-search'
import { useLayerSearchOf } from '@/lib/use-layer-search'
import LayersHeader from './layers-header'
import SectionGroup from './section-group'

/** The left panel's Layers view: its head, then header group, the template's sections, footer group. */
type SectionsTreeProps = {
  /** The open template's name, for the panel's head ("Home page"). */
  templateLabel: string
  /** What the template is previewed with, and "Change" (product, collection and page templates). */
  preview: ReactNode
}

export default function SectionsTree({ templateLabel, preview }: SectionsTreeProps) {
  // Hooks
  const copy = useCopy(customizeContent.groups)
  const panels = useCopy(customizeContent.panels)
  const layers = useCopy(customizeLayersContent.search)
  const [query, setQuery] = useState('')
  const search = useLayerSearchOf(query)

  // Render logic
  return (
    <div className="flex flex-col">
      <LayersHeader title={templateLabel} query={query} onQueryChange={setQuery} />
      {preview}
      <LayerSearchContext value={search}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the rows' own buttons, caught once for the list. */}
        <div className="flex flex-col" onKeyDown={handleLayerKeys}>
          <SectionGroup title={copy.header} everyPage zone={HEADER_ZONE} group="header" />
          <SectionGroup title={copy.template} zone={MAIN_ZONE} group={null} />
          <SectionGroup title={copy.footer} everyPage zone={FOOTER_ZONE} group="footer" />
        </div>
      </LayerSearchContext>
      {search ? (
        <p role="status" className={cn('px-4 py-2', CHROME_META)}>
          {search.hits.size > 0 ? layers.matches(search.hits.size) : panels.noLayers(query.trim())}
        </p>
      ) : null}
    </div>
  )
}
