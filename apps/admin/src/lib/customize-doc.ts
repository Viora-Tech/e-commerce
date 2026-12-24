import { withImportedDefaults } from '@commerce/blocks/imported-defaults'
import { richtextFromLexical } from '@commerce/blocks/lexical-html'
import { withItemKeys } from '@commerce/blocks/section-blocks'
import { migrateSectionSettings } from '@commerce/blocks/section-settings'
import type { TemplateData, TemplateSection } from '@commerce/core/theme'
import type { Config } from '@puckeditor/core'

/**
 * Customize edits one Puck document per template. The header and footer section
 * groups ride along as root drop zones, so a single Puck history covers the
 * whole screen (undo reaches the header too) while each part still saves to its
 * own theme_template row.
 */
export const HEADER_ZONE = 'root:header'
export const FOOTER_ZONE = 'root:footer'
export const MAIN_ZONE = 'root:default-zone'

type CustomizeParts = { header: TemplateData; main: TemplateData; footer: TemplateData }

export type CustomizeDoc = {
  root: { props: Record<string, unknown> }
  content: TemplateSection[]
  zones: Record<string, TemplateSection[]>
}

export function composeDoc({ header, main, footer }: CustomizeParts): CustomizeDoc {
  return {
    root: { props: main.root.props ?? {} },
    content: main.content,
    zones: { [HEADER_ZONE]: header.content, [FOOTER_ZONE]: footer.content },
  }
}

const part = (content: TemplateSection[] | undefined): TemplateData => ({
  root: { props: {} },
  content: content ?? [],
  zones: {},
})

export function splitDoc(doc: CustomizeDoc): CustomizeParts {
  return {
    header: part(doc.zones[HEADER_ZONE]),
    main: { root: { props: doc.root.props ?? {} }, content: doc.content, zones: {} },
    footer: part(doc.zones[FOOTER_ZONE]),
  }
}

/** The sections of one zone of the document, as the tree lists them. */
export function zoneSections(doc: CustomizeDoc, zone: string): TemplateSection[] {
  return zone === MAIN_ZONE ? doc.content : (doc.zones[zone] ?? [])
}

const ZONES = [MAIN_ZONE, HEADER_ZONE, FOOTER_ZONE]

/** Which zone and index a section id sits at, for the canvas overlay's move/duplicate/remove actions. */
export function locateSection(
  doc: CustomizeDoc,
  id: string,
): { zone: string; index: number } | null {
  for (const zone of ZONES) {
    const index = zoneSections(doc, zone).findIndex((s) => s.props.id === id)
    if (index !== -1) return { zone, index }
  }
  return null
}

/** What a load can carry over into old sections (the footer's menus from Navigation). */
export type LoadExtras = {
  /** Menu blocks for a Footer saved before it had any (`legacyMenuBlocks`). */
  footerMenus?: readonly Record<string, unknown>[] | undefined
}

/**
 * A Footer saved before Menu blocks gets the blocks that draw what it drew (the Navigation
 * setting's footer menus), so its columns show in Layers; none when the store has no footer menu.
 */
const withFooterMenus = (props: Record<string, unknown>, extras: LoadExtras) =>
  props.menus == null && extras.footerMenus?.length
    ? { ...props, menus: extras.footerMenus.map((m) => ({ ...m })) }
    : props

const withDefaults = (
  sections: TemplateSection[],
  config: Config,
  imported: boolean,
  extras: LoadExtras = {},
): TemplateSection[] =>
  sections.map((saved) => {
    // An imported theme's sections take its own defaults first (our product-page extras
    // off, #1049), so one imported before those switches existed shows them off, as it renders.
    const stored = imported ? withImportedDefaults(saved) : saved
    // Body copy saved by the retired Lexical field becomes the HTML Puck's richtext field
    // edits (slots included), so the next save stores HTML (`@commerce/blocks` lexical-html).
    const s = { ...stored, props: richtextFromLexical(stored.props) }
    const defaults = config.components[s.type]?.defaultProps as Record<string, unknown> | undefined
    if (!defaults) return s
    const merged = { ...defaults, ...s.props }
    // Sections that carry the shared `settings` schema (packages/blocks/src/section-settings.ts)
    // get it migrated from the section's *raw stored* props — never the already-defaulted
    // `merged` object above, which would mask an old doc's real scheme/padTop/padBottom
    // under `defaultProps.settings` and make the Field panel show the wrong values.
    // The section's own default settings stand in for what it had before settings existed
    // (a hero's 40px frame, a banner's 0px), so the panel shows the look it renders with.
    if ('settings' in defaults)
      merged.settings = migrateSectionSettings(
        s.props as never,
        defaults.settings as Parameters<typeof migrateSectionSettings>[1],
      )
    // Each list item is a block (Layers, the block panel, canvas clicks): give it its `_key`.
    const moved = s.type === 'Footer' ? withFooterMenus(merged, extras) : merged
    const props =
      s.type === 'LiquidSection' ? moved : withItemKeys(moved, config.components[s.type]?.fields)
    return {
      ...s,
      props: withSlotDefaults(s.type, props, config, imported, extras) as TemplateSection['props'],
    }
  })

/**
 * Blocks inside a section's slots (the Blocks theme's groups and blocks) get their defaults too,
 * at any depth: one saved before a setting existed then shows the value it draws with (Width
 * "Fit", Preset "Paragraph"), not an empty control.
 */
function withSlotDefaults(
  type: string,
  props: Record<string, unknown>,
  config: Config,
  imported: boolean,
  extras: LoadExtras,
): Record<string, unknown> {
  const fields = (config.components[type]?.fields ?? {}) as Record<string, { type?: string }>
  const slots = Object.keys(fields).filter(
    (key) => fields[key]?.type === 'slot' && Array.isArray(props[key]),
  )
  if (slots.length === 0) return props
  const next = { ...props }
  for (const key of slots)
    next[key] = withDefaults(next[key] as TemplateSection[], config, imported, extras)
  return next
}

/**
 * Fills each section's props with its component's `defaultProps` before Puck
 * ever sees them. Rows written before a field existed (or seeded straight
 * into the DB, like the header/footer defaults) only carry `{ id }` — Puck's
 * own render merges `defaultProps` under those props, so the section still
 * looked right, but Puck.Fields reads props as stored and showed the field
 * empty, and the very first `onChange` (Puck resolving that same merge into
 * its live state) fired a diff against nothing edited, so "Unsaved changes"
 * lit up on load. Normalising here means what's primed as "saved" already
 * matches what Puck's live state will always look like. `imported`: the theme came from a
 * Shopify zip, whose sections default as `@commerce/blocks/imported-defaults` says.
 */
export function normalizeDoc(
  doc: CustomizeDoc,
  config: Config,
  imported = false,
  extras: LoadExtras = {},
): CustomizeDoc {
  return {
    ...doc,
    content: withDefaults(doc.content, config, imported, extras),
    zones: Object.fromEntries(
      Object.entries(doc.zones).map(([zone, sections]) => [
        zone,
        withDefaults(sections, config, imported, extras),
      ]),
    ),
  }
}

type LoadedPart = { data: TemplateData; saved?: TemplateData | undefined }

/**
 * The page as loaded (drafts over saved) and as last saved, both normalised: a draft that only
 * differs before normalising (an add then undo) then compares as no change.
 */
export function loadedDocs(
  parts: { header: LoadedPart; main: LoadedPart; footer: LoadedPart },
  config: Config,
  imported = false,
  extras: LoadExtras = {},
): { doc: CustomizeDoc; savedDoc: CustomizeDoc } {
  const pick = (saved: boolean): CustomizeParts => ({
    header: (saved && parts.header.saved) || parts.header.data,
    main: (saved && parts.main.saved) || parts.main.data,
    footer: (saved && parts.footer.saved) || parts.footer.data,
  })
  return {
    doc: normalizeDoc(composeDoc(pick(false)), config, imported, extras),
    savedDoc: normalizeDoc(composeDoc(pick(true)), config, imported, extras),
  }
}
