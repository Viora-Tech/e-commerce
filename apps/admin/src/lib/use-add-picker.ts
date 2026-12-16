/**
 * SOURCE OF TRUTH: what the Add popover offers (Figma 1231:163) — WHAT: the categories of the
 * Sections / Blocks tab and the Apps tab for one "+" (a template, the header or footer group, or a
 * section's slot) / WHY: one place decides what can go where; the popover only draws it / WHERE:
 * `components/themes/customize/add-picker.tsx`.
 */
'use client'

import {
  APPS_CATEGORY,
  BLOCKS_IN_GROUPS,
  BLOCKS_THEME_SECTIONS,
  hiddenPackSections,
  sectionCategories,
} from '@commerce/blocks/puck'
import { GROUP_SECTIONS, type SectionGroup } from '@commerce/core/theme'
import { customizeContent } from '@/data/customize'
import { themeImportContent } from '@/data/theme-import'
import { useCopy } from '@/hooks/use-copy'
import { BLOCK_GROUPS, type BlockGroupId, slotAllows } from './customize-add-block'
import { type PickerCategory, type PickerItem, readableType } from './customize-add-picker'
import { type CustomizeDoc, zoneSections } from './customize-doc'
import { useMySections } from './customize-my-sections'
import { likelyGroup, pickerGroups } from './customize-picker-groups'
import { useCustomizePuck } from './customize-puck'
import {
  useEditingThemeId,
  useImportedTheme,
  useOpenTemplate,
  useThemePacks,
} from './customize-theme-context'
import { formatPattern } from './format-date'
import { importedSections, sectionTypeCounts, shopifyTemplateName } from './imported-sections'

/**
 * The Blocks theme's pieces that only go inside a section (Card title, Cart lines, Copyright …),
 * and its header and footer, which their group places: offered by a section's "Add block", never
 * as a section of their own (they used to fill eight "More" groups).
 */
const BLOCKS_THEME_PARTS: ReadonlySet<string> = new Set([
  ...BLOCKS_IN_GROUPS.filter((t) => (BLOCKS_THEME_SECTIONS as readonly string[]).includes(t)),
  'BlocksHeader',
  'BlocksFooter',
])

/** `section`: a "+ Add section" in Layers or on the canvas; `block`: "Add block" in a section. */
export type PickerMode = 'section' | 'block'
/** `saved`: the store's own saved sections (frame 89), on a page's "+" only. */
export type PickerTab = 'main' | 'apps' | 'saved'

type Options = {
  mode: PickerMode
  tab: PickerTab
  zone: string
  group: SectionGroup | null
  /** Where the section goes; the group most likely wanted there is listed (and open) first. */
  index?: number
}

/** Library categories that are blocks to build with rather than whole sections; offered last. */
const BUILD = ['layout', 'elements'] as const
const IMPORTED_TYPE = 'LiquidSection'

type Owners = Record<string, { appId?: string; appName: string; appIcon?: string | undefined }>

/** The categories the popover lists for `tab`, in order. */
export function useAddPicker({ mode, tab, zone, group, index = 0 }: Options): PickerCategory[] {
  const copy = useCopy(customizeContent.addSection)
  const blockCopy = useCopy(customizeContent.addBlock)
  const savedCopy = useCopy(customizeContent.mySections)
  const groups = useCopy(customizeContent.groups)
  const importedCopy = useCopy(themeImportContent.addPanel)
  const components = useCustomizePuck((s) => s.config.components)
  const appTypes = useCustomizePuck(
    (s) => (s.config.categories?.[APPS_CATEGORY]?.components ?? []) as string[],
  )
  const owners = useCustomizePuck((s) => (s.config as { appBlockOwners?: Owners }).appBlockOwners)
  const doc = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const themePacks = useThemePacks()
  const theme = useImportedTheme()
  const template = useOpenTemplate()
  const saved = useMySections(useEditingThemeId())

  const labelOf = (type: string) =>
    (mode === 'block' ? blockCopy.labels[type] : undefined) ??
    components[type]?.label ??
    readableType(type)
  const item = (type: string, source?: string): PickerItem => ({
    key: type,
    label: labelOf(type),
    description: copy.descriptions[type] ?? '',
    type,
    source,
    add: { kind: 'type', type },
  })
  const category = (id: string, title: string, types: readonly string[]): PickerCategory => ({
    id,
    title,
    items: types.map((t) => item(t)),
  })
  const allowed =
    mode === 'block' ? slotAllows(doc, zone, (t) => components[t]?.fields as never) : null
  const fits = (type: string) => !allowed || allowed.includes(type)

  if (tab === 'apps') {
    const byApp = new Map<string, PickerCategory>()
    for (const type of appTypes.filter((t) => components[t] && fits(t))) {
      const owner = owners?.[type]
      const app = owner?.appName ?? 'Other'
      const group = byApp.get(app) ?? {
        id: `app:${app}`,
        title: app,
        items: [],
        app: owner?.appId ? { id: owner.appId, icon: owner.appIcon ?? null } : undefined,
      }
      group.items.push(item(type, app))
      byApp.set(app, group)
    }
    return [...byApp.values()]
  }

  if (tab === 'saved') {
    return [
      {
        id: 'saved',
        title: copy.tabs.saved,
        items: saved.items.map((s) => ({
          key: `saved:${s.id}`,
          label: s.name,
          description: savedCopy.savedOn(
            formatPattern(s.createdAt, { day: 'numeric', month: 'short' }),
          ),
          type: s.block.type,
          handle:
            typeof s.block.props?.sectionType === 'string' ? s.block.props.sectionType : undefined,
          add: { kind: 'saved', section: s },
        })),
      },
    ]
  }

  if (mode === 'block') {
    const grouped = new Set<string>(Object.values(BLOCK_GROUPS).flat())
    // A slot that names its own blocks (the Blocks theme's groups take Heading, Text, Menu …
    // of its own) lists those too; they belong to none of the generic groups.
    const own = (allowed ?? []).filter((t) => components[t] && !grouped.has(t))
    return [
      ...(Object.keys(BLOCK_GROUPS) as BlockGroupId[]).map((id) =>
        category(
          id,
          blockCopy.groups[id],
          BLOCK_GROUPS[id].filter((t) => components[t] && fits(t)),
        ),
      ),
      category('own', copy.groups.blocks, own),
    ].filter((c) => c.items.length > 0)
  }

  const out: PickerCategory[] = []
  // The store's own (imported) theme first: each section where its schema lets it go.
  if (theme) {
    const sections = importedSections(theme, {
      place: group ? { group } : { template: shopifyTemplateName(template ?? 'home') },
      counts: sectionTypeCounts(zoneSections(doc, zone)),
    })
    out.push({
      id: 'imported',
      title: importedCopy.title,
      // The store's own sections are the ones most likely wanted: their group opens first.
      likely: sections.length > 0,
      items: sections.map((s) => ({
        key: `imported:${s.type}:${s.preset}`,
        label: s.name,
        description: copy.preview.imported,
        type: IMPORTED_TYPE,
        handle: s.type,
        add: { kind: 'imported', type: s.type, preset: s.preset, name: s.name },
      })),
    })
  }
  if (group) {
    const hidden = hiddenPackSections(themePacks)
    const types = GROUP_SECTIONS[group].filter(
      (t) => t !== 'Header' && t !== 'Footer' && !hidden.has(t),
    )
    out.push(category(group, groups[group], types))
    return out.filter((c) => c.items.length > 0)
  }
  const library = Object.entries(sectionCategories(themePacks))
  const sections = library.flatMap(([id, c]) =>
    c && !(BUILD as readonly string[]).includes(id)
      ? c.components.filter((t) => !BLOCKS_THEME_PARTS.has(t))
      : [],
  )
  // The group most likely wanted at this "+" goes first, and is the only one open (unless the
  // store's own theme sections, listed above, are open instead).
  const likely = likelyGroup(template, index)
  const ownOpen = out.some((c) => c.likely)
  const short = pickerGroups([...new Set(sections)]).map((g) => {
    const c = category(
      g.id,
      copy.groups[g.id.startsWith('more') ? 'more' : (g.id as never)],
      g.types,
    )
    if (g.parts) {
      c.labels = Object.fromEntries(
        Object.entries(g.parts).map(([type, part]) => [type, copy.buildParts[part]]),
      )
    }
    if (g.id === likely && !ownOpen) c.likely = true
    return c
  })
  out.push(...short.filter((c) => c.id === likely), ...short.filter((c) => c.id !== likely))
  for (const id of BUILD) {
    const c = library.find(([k]) => k === id)?.[1]
    if (c) out.push(category(id, copy.build[id], c.components))
  }
  return out.filter((c) => c.items.length > 0)
}
