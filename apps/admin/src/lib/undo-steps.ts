/**
 * SOURCE OF TRUTH: the words of one undo step (Figma "Editor sidebars · Shopify copy", frame 90).
 * WHAT: compares two editor states that follow each other in Puck's history and says what the
 * merchant did between them: "Changed Hero heading", "Moved FAQ up", "Colours: Brand". / WHY: the
 * history keeps whole states, never what was done; reading the difference covers every way an edit
 * is made (typing, dragging, AI, shortcuts) without each of them naming itself. / WHERE: the list
 * under Undo (`undo-steps-button.tsx`). Pure.
 */
import { type TemplateData, type Theme, withoutComputed } from '@commerce/core/theme'
import { customizeContent } from '@/data/customize'
import type { CustomizeDoc } from './customize-doc'
import { sectionName } from './customize-insert'
import { eachBlock } from './customize-slots'
import { sameSettings, themeSettingsOf } from './theme-settings-history'

type Words = typeof customizeContent.undoSteps
type Block = { type: string; props: Record<string, unknown> & { id: string } }
type Placed = { block: Block; zone: string; parent: string | null; section: string }

export type UndoState = {
  data: CustomizeDoc
  settings: Theme
  /** The block selected after the step, to tell which of two swapped ones was moved. */
  selected?: string | null | undefined
}

export type SettingsGroup = keyof Words['groups']

/** Which Theme settings group a key of the theme belongs to. */
const GROUP_OF: Partial<Record<keyof Theme, SettingsGroup>> = {
  schemes: 'colours',
  shared: 'sharedColours',
  sharedDark: 'sharedColours',
  lightScheme: 'darkMode',
  darkScheme: 'darkMode',
  darkMode: 'darkMode',
  fonts: 'typography',
  buttons: 'buttons',
  shape: 'layout',
  layout: 'layout',
  roundedSections: 'layout',
  cards: 'cards',
  cart: 'cart',
  social: 'social',
  brand: 'brand',
  customCss: 'css',
  appEmbeds: 'appEmbeds',
  preset: 'themeStyle',
  blocks: 'themeStyle',
}

/** By value, whatever order the keys came in (a block's load hands them back in another). */
const text = (value: unknown) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
const same = (a: unknown, b: unknown) => a === b || text(a) === text(b)

/** The document without what blocks work out on load, which is nobody's step. */
function plain(data: CustomizeDoc): CustomizeDoc {
  const strip = (content: unknown) =>
    withoutComputed({ root: { props: {} }, content } as TemplateData).content
  return {
    ...data,
    content: strip(data.content),
    zones: Object.fromEntries(
      Object.entries(data.zones ?? {}).map(([zone, blocks]) => [zone, strip(blocks)]),
    ),
  } as CustomizeDoc
}

/** Every block by id, with the zone it is in and the section it belongs to. */
function placed(data: CustomizeDoc): Map<string, Placed> {
  const out = new Map<string, Placed>()
  eachBlock(data, (b, zone) => {
    const block = b as Block
    // An imported section's own list item: a type and no props. Its edit is the section's.
    if (!block.props) return undefined
    const at = zone.indexOf(':')
    const owner = zone.slice(0, at)
    const parent = owner === 'root' ? null : owner
    out.set(block.props.id, {
      block,
      zone,
      parent,
      section: (parent && out.get(parent)?.section) || block.props.id,
    })
    return undefined
  })
  return out
}

/** A prop's value with every nested block reduced to its id: a child's edit is the child's. */
const ownValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ownValue)
  if (!value || typeof value !== 'object') return value
  const { type, props } = value as Partial<Block>
  if (typeof type === 'string' && props && typeof props === 'object') return null
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ownValue(v)]))
}

const withoutSlots = (props: Block['props']) =>
  Object.fromEntries(
    Object.entries(props)
      .map(([key, value]) => [key, ownValue(value)] as const)
      // A slot that gained or lost a block is told as that block's step; empty is as good as none.
      .filter(([, own]) => !(Array.isArray(own) && own.every((v) => v === null))),
  )

/** The ids of a zone both states have, in order. */
const order = (blocks: Map<string, Placed>, zone: string, both: Map<string, Placed>) =>
  [...blocks.values()]
    .filter((p) => p.zone === zone && both.get(p.block.props.id)?.zone === zone)
    .map((p) => p.block.props.id)

/** What a Theme settings edit changed, or null. */
function settingsStep(before: Theme, after: Theme, words: Words): string | null {
  if (sameSettings(before, after)) return null
  const groups = new Set<SettingsGroup>()
  for (const key of Object.keys(after) as (keyof Theme)[])
    if (!same(before[key], after[key])) groups.add(GROUP_OF[key] ?? 'themeStyle')
  const [only] = groups
  if (groups.size !== 1 || !only) return words.settings(words.groups.themeStyle)
  if (only === 'colours') {
    const scheme = after.schemes.find(
      (s) =>
        !same(
          s,
          before.schemes.find((b) => b.id === s.id),
        ),
    )
    if (scheme) return words.settings(words.groups.colours, scheme.name)
  }
  return words.settings(words.groups[only])
}

/** The step from `before` to `after` in words; null when nothing the merchant sees changed. */
export function describeStep(
  before: UndoState,
  after: UndoState,
  words: Words,
  labelOf: (type: string) => string,
): string | null {
  return (
    settingsStep(before.settings, after.settings, words) ?? pageStep(before, after, words, labelOf)
  )
}

/** The page edit between two states in words; null when there was none. */
function pageStep(
  before: Pick<UndoState, 'data'>,
  after: Pick<UndoState, 'data' | 'selected'>,
  words: Words,
  labelOf: (type: string) => string,
): string | null {
  const was = placed(plain(before.data))
  const now = placed(plain(after.data))

  /** "Hero", or "Hero heading" for a block inside it. */
  const nameIn = (all: Map<string, Placed>, p: Placed): string => {
    const own = sectionName(p.block, labelOf(p.block.type))
    const section = p.parent ? all.get(p.section)?.block : null
    return section ? words.inside(sectionName(section, labelOf(section.type)), own) : own
  }
  // Of several at once (a copied group, say), the outermost names the step.
  const outermost = (list: Placed[], others: Map<string, Placed>) =>
    list.find((p) => !p.parent || others.has(p.parent)) ?? list[0]

  const added = outermost(
    [...now.values()].filter((p) => !was.has(p.block.props.id)),
    was,
  )
  const removed = outermost(
    [...was.values()].filter((p) => !now.has(p.block.props.id)),
    now,
  )
  if (added && removed) return words.changed(nameIn(now, added))
  if (added) return words.added(nameIn(now, added))
  if (removed) return words.removed(nameIn(was, removed))

  for (const p of now.values()) {
    const old = was.get(p.block.props.id)
    if (old && old.zone !== p.zone) return words.moved(nameIn(now, p))
  }
  for (const zone of new Set([...now.values()].map((p) => p.zone))) {
    const from = order(was, zone, now)
    const to = order(now, zone, was)
    if (same(from, to)) continue
    // The one block that, taken out, leaves both orders alike; of two that swapped, the selected.
    const alone = to.filter((id) =>
      same(
        from.filter((x) => x !== id),
        to.filter((x) => x !== id),
      ),
    )
    const id = alone.find((x) => x === after.selected) ?? alone[0] ?? to[0]
    const p = id ? now.get(id) : undefined
    if (!id || !p) continue
    return words.moved(nameIn(now, p), to.indexOf(id) < from.indexOf(id) ? 'up' : 'down')
  }

  for (const p of now.values()) {
    const old = was.get(p.block.props.id)
    if (!old) continue
    const a = withoutSlots(old.block.props)
    const b = withoutSlots(p.block.props)
    if (same(a, b)) continue
    if ((a._hidden === true) !== (b._hidden === true))
      return b._hidden === true ? words.hid(nameIn(now, p)) : words.showed(nameIn(now, p))
    if (!same(a._name, b._name)) return words.renamed(nameIn(now, p))
    return words.changed(nameIn(now, p))
  }
  return same(before.data.root, after.data.root) ? null : words.page
}

/** One entry of Puck's history. The first one, the page as opened, has no id. */
export type HistoryEntry = { id?: string | undefined; state: { data?: unknown; ui?: unknown } }

/** Two history entries with nothing the merchant did between them. */
function isEmptyStep(before: HistoryEntry, after: HistoryEntry): boolean {
  if (!before.state.data || !after.state.data) return false
  if (!sameSettings(themeSettingsOf(before.state.ui), themeSettingsOf(after.state.ui))) return false
  const data = (entry: HistoryEntry) => ({ data: entry.state.data as CustomizeDoc })
  return pageStep(data(before), data(after), customizeContent.undoSteps, (type) => type) === null
}

/**
 * The history without its empty steps. Puck records one whenever a block finishes loading its
 * products or posts (its own `replace` on load), so a page opened with Undo already on and the
 * first press did nothing. The loaded state takes the place of the one before it. `known` holds
 * the ids already found to be real steps, so each is compared once. The same array when all are.
 */
export function withoutEmptySteps<T extends HistoryEntry>(
  histories: readonly T[],
  known: Set<string>,
): readonly T[] {
  const out: T[] = []
  for (const entry of histories) {
    const before = out.at(-1)
    if (!before || (entry.id && known.has(entry.id)) || !isEmptyStep(before, entry)) {
      if (entry.id) known.add(entry.id)
      out.push(entry)
    } else out[out.length - 1] = { ...entry, id: before.id }
  }
  return out.length === histories.length ? histories : out
}
