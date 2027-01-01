/**
 * What Customize tells the real-store-page canvas about our OWN theme's sections (the imported
 * theme's half is `liquid-design-frame.ts`): each group's sections in page order with the name
 * Layers shows and whether the page has only one of it, and the selection. The page wraps every
 * section in `#shopify-section-<Puck id>` in design mode, so the ids are the Puck ids and nothing
 * is rendered from here: the server draws the page from the drafts. Plain logic, no React.
 */
import {
  SINGLE_SECTIONS,
  stableTemplateJson,
  type TemplateSection,
  withoutComputed,
} from '@commerce/core/theme'
import type {
  DesignBlockSignature,
  DesignModeSection,
  DesignModeSelection,
} from '@commerce/core/theme-design-mode'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import { sectionName } from './customize-insert'
import { itemBlockRows } from './customize-item-blocks'
import { locateBlock, slotOwner } from './customize-slots'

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

/** The section (root-zone block) a block sits in at any depth; the block itself at the top. */
export function topSectionOf(doc: CustomizeDoc, id: string): string | null {
  const at = locateBlock(doc, id)
  if (!at) return null
  let current = { id, zone: at.zone }
  for (let depth = 0; depth < 64; depth++) {
    const owner = slotOwner(doc, current.zone)
    if (!owner) return current.id
    current = owner
  }
  return current.id
}

/**
 * The selected section, by its id on the page (its Puck id), and its block picked, if any. A
 * group or block nested in a section's slot (the Blocks theme) is that section's block, so the
 * canvas outlines it, not the whole section.
 */
export function ownFrameSelection(
  selectedId: string | null,
  focus: { sectionId: string; blockId: string } | null = null,
  doc?: CustomizeDoc,
): DesignModeSelection {
  if (!selectedId) return null
  const top = doc ? topSectionOf(doc, selectedId) : null
  if (top && top !== selectedId) return { sectionId: top, blockId: selectedId }
  return { sectionId: selectedId, blockId: focus?.sectionId === selectedId ? focus.blockId : null }
}

const SIGNATURE_TEXT_MAX = 200

const plainText = (value: string) =>
  value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const LINK = /^(https?:\/\/|\/|mailto:|tel:)/i

/** One item's words, links and picture urls, searched through its nested values. */
function signatureOf(id: string, item: Record<string, unknown>): DesignBlockSignature {
  const texts = new Set<string>()
  const links = new Set<string>()
  const images = new Set<string>()
  const visit = (value: unknown, key: string, depth: number) => {
    if (depth > 3 || key.startsWith('_')) return
    if (typeof value === 'string') {
      if (LINK.test(value.trim())) links.add(value.trim())
      else {
        const text = plainText(value)
        if (text.length >= 2 && text.length <= SIGNATURE_TEXT_MAX) texts.add(text)
      }
      return
    }
    if (Array.isArray(value)) {
      for (const v of value) visit(v, key, depth + 1)
      return
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>
      if (typeof obj.url === 'string' && obj.url) images.add(obj.url)
      if (typeof obj.href === 'string' && obj.href) links.add(obj.href)
      for (const [k, v] of Object.entries(obj))
        if (k !== 'url' && k !== 'href') visit(v, k, depth + 1)
    }
  }
  for (const [key, value] of Object.entries(item)) visit(value, key, 0)
  return { id, texts: [...texts], links: [...links], images: [...images] }
}

/**
 * Every visible block of our own sections, by section id, as the page matches a click to one:
 * a click on an announcement's words selects that announcement, not the whole bar.
 */
export function ownBlockSignatures(
  doc: CustomizeDoc,
  fieldsOf: (type: string) => Record<string, unknown> | undefined,
  /** Words a block draws that are not in its own settings (a footer Menu block's links). */
  drawnWords?: (
    type: string,
    list: string,
    item: Record<string, unknown>,
  ) => { texts: string[]; links: string[] },
): Record<string, DesignBlockSignature[]> {
  const out: Record<string, DesignBlockSignature[]> = {}
  const sections = [
    ...(doc.zones[HEADER_ZONE] ?? []),
    ...doc.content,
    ...(doc.zones[FOOTER_ZONE] ?? []),
  ]
  for (const section of sections) {
    const fields = fieldsOf(section.type)
    const rows = itemBlockRows(section.props, fields, (i) => String(i)).filter((r) => !r.hidden)
    if (rows.length === 0) continue
    out[String(section.props.id)] = rows.map((row) => {
      const items = section.props[row.list] as Record<string, unknown>[]
      const item = items[row.at] ?? {}
      const own = signatureOf(row.id, item)
      const drawn = drawnWords?.(section.type, row.list, item)
      return drawn
        ? { ...own, texts: [...own.texts, ...drawn.texts], links: [...own.links, ...drawn.links] }
        : own
    })
  }
  return out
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

/**
 * An edit to our own sections on an imported theme's page, where the theme's own sections travel
 * with `theme-design:state`: the ones to draw again, and whether one came onto the page (added,
 * duplicated, shown, brought back by undo), which the page may not hold yet.
 */
export function changedNativeSections(
  before: CustomizeDoc,
  after: CustomizeDoc,
  open: string,
): { added: boolean; edited: ReturnType<typeof changedOwnSections> } {
  const shown = new Set(
    [...Object.values(before.zones).flat(), ...before.content]
      .filter((s) => s.props._hidden !== true)
      .map((s) => String(s.props.id)),
  )
  // Moving a section or an undo hands every section over as a new object: compare what they hold.
  const old = new Map(
    [...Object.values(before.zones).flat(), ...before.content].map((s) => [String(s.props.id), s]),
  )
  const held = (s: TemplateSection) =>
    stableTemplateJson(withoutComputed({ root: {}, content: [s] }))
  const edited = changedOwnSections(before, after, open).filter(({ id, block }) => {
    if (block.type === LIQUID_SECTION || block.props._hidden === true) return false
    const was = old.get(id)
    return !was || !shown.has(id) || held(was) !== held(block)
  })
  return { added: edited.some((s) => !shown.has(s.id)), edited }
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
