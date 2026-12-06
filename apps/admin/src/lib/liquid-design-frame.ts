import type { DesignModeSection, DesignModeSelection } from '@commerce/core/theme-design-mode'
import {
  LIQUID_SECTION,
  liquidPlacement,
  type ShopifySectionSchema,
  schemaText,
} from '@commerce/core/theme-import'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import type { LiquidBlockFocus } from './customize-theme-context'

/**
 * What Customize tells its "Theme scripts" frame (the store page with the imported theme's scripts
 * running, `@commerce/core/theme-design-mode`): every imported section by group, in order, as the
 * engine renders it with the unsaved settings, and the selection. Plain logic, no React.
 */

type Schemas = Record<string, ShopifySectionSchema>

/** Puck zone → Liquid's `section.location`. */
const GROUPS: [zone: string | null, location: string][] = [
  [HEADER_ZONE, 'header-group'],
  [null, 'template'],
  [FOOTER_ZONE, 'footer-group'],
]

type Placed = DesignModeSection & { puckId: string; hidden: boolean }

function placed(
  doc: CustomizeDoc,
  schemas: Schemas,
  locale: Record<string, unknown> = {},
): Record<string, Placed[]> {
  const out: Record<string, Placed[]> = {}
  for (const [zone, location] of GROUPS) {
    const items = zone ? (doc.zones[zone] ?? []) : doc.content
    out[location] = items.flatMap((item, index) => {
      if (item.type !== LIQUID_SECTION) return []
      const props = item.props as Record<string, unknown>
      const type = typeof props.sectionType === 'string' ? props.sectionType : ''
      const schema = schemas[type]
      const placement = liquidPlacement(props, schema, location, index)
      const custom = typeof props._name === 'string' ? props._name.trim() : ''
      return [
        {
          id: placement.id,
          placement,
          puckId: String(props.id ?? ''),
          name: custom || schemaText(schema?.name, locale) || type,
          // The template's main section (Shopify's `main-*`) is one per page.
          locked: type.startsWith('main-'),
          hidden: props._hidden === true,
        },
      ]
    })
  }
  return out
}

/** The page's imported sections by group, each in page order; hidden ones left off the page. */
export function designFrameZones(
  doc: CustomizeDoc,
  schemas: Schemas,
  locale: Record<string, unknown> = {},
): Record<string, DesignModeSection[]> {
  return Object.fromEntries(
    Object.entries(placed(doc, schemas, locale)).map(([location, list]) => [
      location,
      list
        .filter((s) => !s.hidden)
        .map(({ id, placement, name, locked }) => ({
          id,
          placement,
          name,
          locked,
        })),
    ]),
  )
}

/** The selected section (and the block Layers opened in it), by Shopify's section id. */
export function designFrameSelection(
  doc: CustomizeDoc,
  schemas: Schemas,
  selectedId: string | null,
  focus: LiquidBlockFocus | null,
): DesignModeSelection {
  const puckId = focus?.sectionId ?? selectedId
  if (!puckId) return null
  const hit = Object.values(placed(doc, schemas))
    .flat()
    .find((s) => s.puckId === puckId)
  if (!hit) return null
  return { sectionId: hit.id, blockId: focus?.sectionId === puckId ? focus.blockId : null }
}

/** The Puck item behind a section the frame says was clicked. */
export function puckIdForSection(
  doc: CustomizeDoc,
  schemas: Schemas,
  sectionId: string,
): string | null {
  const hit = Object.values(placed(doc, schemas))
    .flat()
    .find((s) => s.id === sectionId)
  return hit?.puckId || null
}

/** A section's Shopify id from its Puck id (a Layers row), or null. */
export function sectionIdForPuck(
  doc: CustomizeDoc,
  schemas: Schemas,
  puckId: string | null,
): string | null {
  if (!puckId) return null
  const hit = Object.values(placed(doc, schemas))
    .flat()
    .find((s) => s.puckId === puckId)
  return hit?.id ?? null
}
