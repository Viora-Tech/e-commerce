'use client'

import { type SectionGroup, SINGLE_SECTIONS } from '@commerce/core/theme'
import type { ReactNode } from 'react'
import {
  type CustomizeDoc,
  FOOTER_ZONE,
  HEADER_ZONE,
  MAIN_ZONE,
  zoneSections,
} from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import SectionTreeItem from './section-tree-item'

type SectionTreeEntryProps = {
  zone: string
  group: SectionGroup | null
  index: number
  count: number
  handle: ReactNode
  isNew: boolean
}

/**
 * A row of a Layers group, following its own section in the Puck store: Puck keeps an
 * unedited section the same object, so an edit redraws the edited row and not its
 * neighbours, and a selection redraws the two rows it moves between.
 */
export default function SectionTreeEntry({
  zone,
  group,
  index,
  count,
  handle,
  isNew,
}: SectionTreeEntryProps) {
  // Hooks
  const section = useCustomizePuck(
    (s) => zoneSections(s.appState.data as unknown as CustomizeDoc, zone)[index],
  )
  const label = useCustomizePuck((s) =>
    section ? (s.config.components[section.type]?.label ?? section.type) : '',
  )
  const selected = useCustomizePuck(
    (s) => s.appState.ui.itemSelector?.zone === zone && s.appState.ui.itemSelector.index === index,
  )
  // Its place on the whole page, the header's and footer's sections included, as one string so
  // an edit elsewhere does not redraw the row.
  const place = useCustomizePuck((s) => {
    const data = s.appState.data as unknown as CustomizeDoc
    const zones = [HEADER_ZONE, MAIN_ZONE, FOOTER_ZONE]
    const counts = zones.map((z) => zoneSections(data, z).length)
    const before = counts.slice(0, zones.indexOf(zone)).reduce((sum, n) => sum + n, 0)
    return `${before + index + 1}/${counts.reduce((sum, n) => sum + n, 0)}`
  })

  // Early returns
  if (!section) return null

  // Render logic
  const [at = 1, of = 1] = place.split('/').map(Number)
  return (
    <SectionTreeItem
      section={section}
      zone={zone}
      group={group}
      index={index}
      count={count}
      label={label}
      selected={selected}
      locked={SINGLE_SECTIONS.has(section.type)}
      handle={handle}
      isNew={isNew}
      place={{ at, of }}
    />
  )
}
