/**
 * SOURCE OF TRUTH: the Add popover's list (Figma 1231:163) — WHAT: what one row of the popover
 * is, how a search filters the categories and which rows show (folded categories hide their
 * items) / WHY: the list, the keyboard and the preview all walk the same flat rows / WHERE: built
 * by `use-add-picker.ts`, drawn by `components/themes/customize/add-picker*.tsx`.
 *
 * Plain logic with no JSX, so it sits outside the component-structure rule.
 */
import type { CustomSection } from '@commerce/core/theme'

/**
 * A readable name from a component type, for one whose config has no label yet:
 * `BlocksFeatures` → "Features", `KitStickyBar` → "Sticky bar". The pack prefix goes, the
 * words split and only the first keeps its capital, so a raw type never shows in the panel.
 */
export function readableType(type: string): string {
  const bare = type.replace(/^(Blocks|Kit)(?=[A-Z])/, '')
  const words = bare.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' ')
  return words.map((w, i) => (i === 0 ? w : w.toLowerCase())).join(' ')
}

/** What a click on a row adds. */
export type PickerAdd =
  /** A library section, layout or element block, or an app's block, with its defaults. */
  | { kind: 'type'; type: string }
  /** A section of the store's imported theme, from one of its presets. */
  | { kind: 'imported'; type: string; preset: number; name: string }
  /** A fresh copy of one of the store's saved sections. */
  | { kind: 'saved'; section: CustomSection }

export type PickerItem = {
  /** Unique in the list. */
  key: string
  label: string
  description: string
  /** The component type the icon and picture are looked up by (`LiquidSection` for imported). */
  type: string
  /** An imported section's file name, for its glyph. */
  handle?: string | undefined
  /** The app that brings it, shown under its description. */
  source?: string | undefined
  add: PickerAdd
}

export type PickerCategory = {
  id: string
  title: string
  items: PickerItem[]
  /** The Apps tab: the app the group is, for its logo. */
  app?: { id: string; icon: string | null } | undefined
  /** Small labels inside the group (Build your own's parts): item key → label shown above it. */
  labels?: Record<string, string> | undefined
  /** The group that suits where the "+" was clicked: the only one open at first. */
  likely?: boolean | undefined
}

export type PickerRow =
  | { kind: 'category'; key: string; category: PickerCategory; open: boolean }
  /**
   * `label`: the small part label drawn above this item (none in search results). `detail`: a few
   * words after the name in search results, where another match has the same name.
   */
  | {
      kind: 'item'
      key: string
      item: PickerItem
      label?: string | undefined
      detail?: string | undefined
    }

/** The words that tell namesakes apart: the store's own theme, My sections, then per type. */
export type NamesakeWords = { theme: string; saved: string; types: Record<string, string> }

/** What an item really is, for a search match whose name another match has too. */
function detailOf(item: PickerItem, alike: readonly PickerItem[], words: NamesakeWords): string {
  const { add } = item
  if (add.kind === 'imported') {
    // Two of the theme's own with one name: their file names differ.
    const own = alike.filter((i) => i.add.kind === 'imported')
    return own.some((i) => i.key !== item.key && i.handle !== item.handle) && item.handle
      ? item.handle
      : words.theme
  }
  if (add.kind === 'saved') return words.saved
  return words.types[item.type] ?? item.source ?? item.description
}

/**
 * Keeps the items whose name, description or file name has `needle`, and the categories that
 * still have one.
 */
export function filterCategories(
  categories: readonly PickerCategory[],
  needle: string,
): PickerCategory[] {
  const q = needle.trim().toLowerCase()
  if (!q) return [...categories]
  return categories
    .map((c) => ({
      ...c,
      items: c.items.filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          (i.handle?.toLowerCase().includes(q) ?? false),
      ),
    }))
    .filter((c) => c.items.length > 0)
}

/**
 * The rows on screen, top to bottom: each category's heading, then its items while it is open. A
 * search shows one flat list of the matches instead, with no headings or part labels (each item
 * once; `words` then tell apart the ones with the same name).
 */
export function pickerRows(
  categories: readonly PickerCategory[],
  open: ReadonlySet<string>,
  searching: boolean,
  words?: NamesakeWords,
): PickerRow[] {
  if (searching) {
    const items = new Map(categories.flatMap((c) => c.items.map((i) => [i.key, i] as const)))
    return [...items.values()].map((item): PickerRow => {
      const name = item.label.toLowerCase()
      const alike = words ? [...items.values()].filter((i) => i.label.toLowerCase() === name) : []
      const detail =
        words && alike.length > 1 ? detailOf(item, alike, words) || undefined : undefined
      return { kind: 'item', key: item.key, item, detail }
    })
  }
  return categories.flatMap((category) => {
    const isOpen = open.has(category.id)
    return [
      { kind: 'category', key: `c:${category.id}`, category, open: isOpen } as PickerRow,
      ...(isOpen
        ? category.items.map(
            (item) =>
              ({
                kind: 'item',
                key: item.key,
                item,
                label: category.labels?.[item.key],
              }) as PickerRow,
          )
        : []),
    ]
  })
}

/** The row `step` rows from `key` (wrapping), for ↑ and ↓; the first row when none is active. */
export function stepRow(
  rows: readonly PickerRow[],
  key: string | null,
  step: 1 | -1,
): string | null {
  if (rows.length === 0) return null
  const at = rows.findIndex((r) => r.key === key)
  if (at < 0) return rows[step === 1 ? 0 : rows.length - 1]?.key ?? null
  return rows[(at + step + rows.length) % rows.length]?.key ?? null
}

/** The first item in the list, previewed before the pointer reaches one. */
export function firstItem(rows: readonly PickerRow[]): PickerItem | null {
  for (const row of rows) if (row.kind === 'item') return row.item
  return null
}
