'use client'

import { cn } from '@commerce/ui/lib/utils'
import { type ReactNode, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_META } from '@/lib/customize-chrome'
import {
  type CustomizeDoc,
  FOOTER_ZONE,
  HEADER_ZONE,
  MAIN_ZONE,
  zoneSections,
} from '@/lib/customize-doc'
import { layerMatches } from '@/lib/customize-layers'
import { useCustomizePuck } from '@/lib/customize-puck'
import LayersHeader from './layers-header'
import SectionGroup from './section-group'

/** The left panel's Layers view: its head, then header group, the template's sections, footer group. */
type SectionsTreeProps = {
  /** The open template's name, for the panel's head ("Home page"). */
  templateLabel: string
  /** What the template is previewed with, and "Change" (product, collection and page templates). */
  preview: ReactNode
}

type Store = Parameters<Parameters<typeof useCustomizePuck>[0]>[0]

const ZONES = [HEADER_ZONE, MAIN_ZONE, FOOTER_ZONE]

/** Whether any section in the three groups matches the search (true with no search). */
function anyMatch(s: Store, query: string): boolean {
  if (!query.trim()) return true
  const labelOf = (type: string) => s.config.components[type]?.label ?? type
  const doc = s.appState.data as unknown as CustomizeDoc
  return ZONES.some((zone) =>
    zoneSections(doc, zone).some((section) => layerMatches(section, labelOf, query)),
  )
}

export default function SectionsTree({ templateLabel, preview }: SectionsTreeProps) {
  // Hooks
  const copy = useCopy(customizeContent.groups)
  const panels = useCopy(customizeContent.panels)
  const [query, setQuery] = useState('')
  const found = useCustomizePuck((s) => anyMatch(s, query))

  // Render logic
  return (
    <div className="flex flex-col">
      <LayersHeader title={templateLabel} query={query} onQueryChange={setQuery} />
      {preview}
      {found ? null : (
        <p className={cn('px-4 py-2', CHROME_META)}>{panels.noLayers(query.trim())}</p>
      )}
      <div className="flex flex-col">
        <SectionGroup
          title={copy.header}
          everyPage
          zone={HEADER_ZONE}
          group="header"
          query={query}
        />
        <SectionGroup title={copy.template} zone={MAIN_ZONE} group={null} query={query} />
        <SectionGroup
          title={copy.footer}
          everyPage
          zone={FOOTER_ZONE}
          group="footer"
          query={query}
        />
      </div>
    </div>
  )
}
