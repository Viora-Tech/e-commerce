/**
 * What Customize tells the real-store-page canvas about our OWN theme's sections (the imported
 * theme's half is `liquid-design-frame.ts`): each group's sections in page order with the name
 * Layers shows and whether the page has only one of it, and the selection. The page wraps every
 * section in `#shopify-section-<Puck id>` in design mode, so the ids are the Puck ids and nothing
 * is rendered from here: the server draws the page from the drafts. Plain logic, no React.
 */
import { SINGLE_SECTIONS } from '@commerce/core/theme'
import type { DesignModeSection, DesignModeSelection } from '@commerce/core/theme-design-mode'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import { sectionName } from './customize-insert'

/** Puck zone → the canvas's group name (as an imported theme's `section.location`). */
const GROUPS: [zone: string | null, location: string][] = [
  [HEADER_ZONE, 'header-group'],
  [null, 'template'],
  [FOOTER_ZONE, 'footer-group'],
]

/** The page's own sections by group, in order; hidden ones are not on the page. */
export function ownFrameZones(
  doc: CustomizeDoc,
  labelOf: (type: string) => string,
): Record<string, DesignModeSection[]> {
  return Object.fromEntries(
    GROUPS.map(([zone, location]) => {
      const items = zone ? (doc.zones[zone] ?? []) : doc.content
      return [
        location,
        items
          .filter((s) => s.props._hidden !== true)
          .map((s) => ({
            id: String(s.props.id),
            placement: null,
            name: sectionName(s, labelOf(s.type)),
            locked: SINGLE_SECTIONS.has(s.type),
          })),
      ]
    }),
  )
}

/** The selected section, by its id on the page (its Puck id). */
export function ownFrameSelection(selectedId: string | null): DesignModeSelection {
  return selectedId ? { sectionId: selectedId, blockId: null } : null
}
