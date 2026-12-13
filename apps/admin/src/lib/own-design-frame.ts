/**
 * What Customize tells the real-store-page canvas about our OWN theme's sections (the imported
 * theme's half is `liquid-design-frame.ts`): each group's sections in page order with the name
 * Layers shows and whether the page has only one of it, and the selection. The page wraps every
 * section in `#shopify-section-<Puck id>` in design mode, so the ids are the Puck ids and nothing
 * is rendered from here: the server draws the page from the drafts. Plain logic, no React.
 */
import { SINGLE_SECTIONS, type TemplateSection } from '@commerce/core/theme'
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

/**
 * The page's layout as one string: each group's sections in order and which are hidden. Equal
 * before and after an edit means only settings changed, so the canvas can redraw just the edited
 * sections instead of fetching the page.
 */
export function ownFrameStructure(doc: CustomizeDoc): string {
  return JSON.stringify(
    GROUPS.map(([zone]) =>
      (zone ? (doc.zones[zone] ?? []) : doc.content).map(
        (s) => `${String(s.props.id)}${s.props._hidden === true ? ':hidden' : ''}`,
      ),
    ),
  )
}

/** The template a group's section is stored in: `header`, `footer`, or the open template. */
const templateOf = (zone: string | null, open: string) =>
  zone === HEADER_ZONE ? 'header' : zone === FOOTER_ZONE ? 'footer' : open

/**
 * The top-level sections an edit changed, with the template each belongs to. Puck keeps an
 * unedited section the same object, so this is a reference check (an edit to a nested block
 * changes its section too).
 */
export function changedOwnSections(
  before: CustomizeDoc,
  after: CustomizeDoc,
  open: string,
): { id: string; template: string; block: TemplateSection }[] {
  const old = new Map<string, unknown>()
  for (const [zone] of GROUPS)
    for (const s of zone ? (before.zones[zone] ?? []) : before.content)
      old.set(String(s.props.id), s)
  return GROUPS.flatMap(([zone]) =>
    (zone ? (after.zones[zone] ?? []) : after.content).flatMap((s) => {
      const id = String(s.props.id)
      return old.get(id) === s ? [] : [{ id, template: templateOf(zone, open), block: s }]
    }),
  )
}

/** Settings whose strings are never words on the page (links, pictures, colours, choices). */
const NOT_WORDS =
  /(^id$|url|href|src|link|image|video|poster|colou?r|scheme|align|layout|style|variant|size|icon|handle|type|position|animation)/i

/**
 * The words an edit changed in a section's settings, as [before, after] pairs: every string at
 * the same place in both (nested blocks included) that differs, leaving out settings that are
 * never shown as words and empty starting values (nothing on the page to find).
 */
export function changedTexts(before: unknown, after: unknown, key = ''): [string, string][] {
  if (typeof before === 'string' && typeof after === 'string') {
    return before !== after && before.trim() !== '' && !NOT_WORDS.test(key) ? [[before, after]] : []
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) return []
    return before.flatMap((item, i) => changedTexts(item, after[i], key))
  }
  if (typeof before !== 'object' || typeof after !== 'object' || !before || !after) return []
  if (before === after) return []
  const a = before as Record<string, unknown>
  const b = after as Record<string, unknown>
  return Object.keys(b).flatMap((k) => (k in a ? changedTexts(a[k], b[k], k) : []))
}
