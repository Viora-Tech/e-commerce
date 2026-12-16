'use client'

import { firstStyleDiffers, presetProps, presetsFor } from '@commerce/blocks/section-presets'
import {
  isSectionHidden,
  MAX_BLOCK_DEPTH,
  MAX_VISIBLE_SECTIONS,
  type SectionGroup,
  type TemplateSection,
} from '@commerce/core/theme'
import { InfoIcon, TriangleAlert } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, useState } from 'react'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { themeImportContent } from '@/data/theme-import'
import { useCopy } from '@/hooks/use-copy'
import { blockLanding } from '@/lib/customize-add-block'
import {
  filterCategories,
  type PickerItem,
  pickerRows,
  readableType,
  stepRow,
} from '@/lib/customize-add-picker'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { type CustomizeDoc, MAIN_ZONE, zoneSections } from '@/lib/customize-doc'
import { SEGMENT_ON } from '@/lib/customize-field-styles'
import { clampInsertIndex, insertActions, sectionName } from '@/lib/customize-insert'
import { useCustomizePuck } from '@/lib/customize-puck'
import { fitsInZone, insertCopyActions, zoneItems } from '@/lib/customize-slots'
import { useImportedTheme } from '@/lib/customize-theme-context'
import { newImportedSection } from '@/lib/imported-sections'
import { type PickerMode, type PickerTab, useAddPicker } from '@/lib/use-add-picker'
import AddPickerList from './add-picker-list'
import AddPickerPreview from './add-picker-preview'
import AddPickerSaved from './add-picker-saved'

type AddPickerProps = {
  /** `section`: Sections | Apps | Saved; `block` (a section's slot): Blocks | Apps. */
  mode: PickerMode
  /** Puck zone the new section or block lands in. */
  zone: string
  /** Header and footer groups only take their own sections. */
  group: SectionGroup | null
  /** Where it goes in `zone` (0 = first); `count` puts it at the end. */
  index: number
  /** How many items `zone` holds now, to keep `index` in range. */
  count: number
  /** Closes the popover this sits in. */
  onDone: () => void
}

/**
 * The Add popover, Shopify's (Figma "Editor sidebars · Shopify copy", frames 15, 16, 86 and 89).
 *
 * - Sections (18rem × 30rem): a search, Sections | Apps | Saved, folding groups with one open,
 *   2rem rows with a small icon and the name; the row under the pointer or the arrow keys shows
 *   its picture, name and one line in a 20rem card beside the list. Saved lists the store's own
 *   saved sections (a page's "+" only: a header or footer takes its own kinds).
 * - Blocks (17rem, under the Add block row): a search, Blocks | Apps, then only the blocks this
 *   place accepts under small grey group labels; no preview, so it stays fast.
 *
 * One flat list of matches while searching. A click adds it where the "+" was clicked and selects
 * it; ↑ ↓ move, Enter adds or folds, Escape closes (the popover). The footer says where it goes.
 */
export default function AddPicker({ mode, zone, group, index, count, onDone }: AddPickerProps) {
  // Hooks
  const copy = useCopy(customizeContent.addSection)
  const blockCopy = useCopy(customizeContent.addBlock)
  const mineCopy = useCopy(customizeContent.mySections)
  const importedCopy = useCopy(themeImportContent.addPanel)
  const nestCopy = useCopy(customizeLayersContent.nesting)
  const [tab, setTab] = useState<PickerTab>('main')
  const [query, setQuery] = useState('')
  /** Open categories by id; null until the merchant folds one (until then only the likely one). */
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [previewed, setPreviewed] = useState<PickerItem | null>(null)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const components = useCustomizePuck((s) => s.config.components)
  const doc = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const theme = useImportedTheme()
  const categories = useAddPicker({ mode, tab, zone, group, index })

  // Helpers
  const labelOf = (type: string) => components[type]?.label ?? readableType(type)
  const defaultsOf = (type: string) =>
    (components[type]?.defaultProps ?? {}) as Record<string, unknown>

  // Event handlers
  // Past the nesting limit (a saved section or preset with groups inside): refused, as Shopify does.
  const tooDeep = (block: TemplateSection) => {
    if (fitsInZone(doc, zone, block)) return false
    toast.error(nestCopy.tooDeep(MAX_BLOCK_DEPTH))
    return true
  }

  const handleAdd = (item: PickerItem, presetId?: string) => {
    if (full) return
    const target = { zone, index }
    const add = item.add
    if (add.kind === 'imported') {
      const block = theme ? newImportedSection(theme, add.type, add.preset) : null
      if (!block || tooDeep(block)) return
      for (const action of insertCopyActions(target, block, count)) dispatch(action)
      toast.success(importedCopy.added(add.name))
    } else if (add.kind === 'saved') {
      const block = add.section.block as TemplateSection
      if (tooDeep(block)) return
      for (const action of insertCopyActions(target, block, count)) dispatch(action)
      toast.success(mineCopy.added(add.section.name))
    } else if (presetId || firstStyleDiffers(add.type, defaultsOf(add.type))) {
      // A picked style, or a section whose first style is a whole tree (the Blocks footer).
      const style = presetId ?? presetsFor(add.type)[0]?.id ?? ''
      const props = {
        ...presetProps(add.type, style, defaultsOf(add.type), defaultsOf),
        id: add.type,
      }
      const block = { type: add.type, props } as TemplateSection
      if (tooDeep(block)) return
      for (const action of insertCopyActions(target, block, count)) dispatch(action)
    } else {
      const props = (components[add.type]?.defaultProps ?? {}) as TemplateSection['props']
      if (tooDeep({ type: add.type, props } as TemplateSection)) return
      for (const action of insertActions(target, add.type, count)) dispatch(action)
    }
    setQuery('')
    onDone()
  }

  const handleToggle = (id: string) =>
    setOpen(() => {
      const next = new Set(openIds)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const handleActivate = (key: string) => {
    setActive(key)
    const row = rows.find((r) => r.key === key)
    if (row?.kind === 'item') setPreviewed(row.item)
  }

  const handleTab = (next: PickerTab) => {
    setTab(next)
    setOpen(null)
    setActive(null)
    setPreviewed(null)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = stepRow(rows, active, e.key === 'ArrowDown' ? 1 : -1)
      if (next) handleActivate(next)
    } else if (e.key === 'Enter' && activeRow) {
      e.preventDefault()
      if (activeRow.kind === 'item') handleAdd(activeRow.item)
      else if (mode === 'section') handleToggle(activeRow.category.id)
    }
  }

  // Render logic
  // Read by the handlers above when they run, after this render has set them.
  const savedTab = tab === 'saved'
  // Saved sections are one flat list, newest first, searched or not.
  const searching = query.trim() !== '' || savedTab
  const shown = filterCategories(categories, query)
  // At first only the group that suits this "+" is open (the first one where none is marked).
  const opening = categories.find((c) => c.likely) ?? categories[0]
  // Blocks are few: every group stays open under its label.
  const openIds =
    mode === 'block'
      ? new Set(categories.map((c) => c.id))
      : (open ?? new Set(opening ? [opening.id] : []))
  const rows = pickerRows(shown, openIds, searching, copy.namesakes)
  const activeRow = rows.find((r) => r.key === active) ?? null
  const preview = previewed && rows.some((r) => r.key === previewed.key) ? previewed : null
  const full =
    mode === 'section' &&
    zone === MAIN_ZONE &&
    zoneSections(doc, MAIN_ZONE).filter((s) => !isSectionHidden(s)).length >= MAX_VISIBLE_SECTIONS
  const where = copy.lands.where[group ?? 'template']
  const at = clampInsertIndex(index, count)
  const before = at > 0 ? (zoneItems(doc, zone)[at - 1] ?? null) : null
  let footer: string | null = null
  if (mode === 'section') {
    footer = before
      ? copy.lands.after(sectionName(before, labelOf(before.type)), where)
      : copy.lands.first(where)
  } else {
    const landing = blockLanding(doc, zone, at)
    const parent = landing.parent ? sectionName(landing.parent, labelOf(landing.parent.type)) : null
    if (parent && landing.before)
      footer = blockCopy.after(parent, sectionName(landing.before, labelOf(landing.before.type)))
    else if (parent) footer = blockCopy.first(parent)
  }
  const tabs: { id: PickerTab; label: string }[] = [
    { id: 'main', label: mode === 'block' ? copy.tabs.blocks : copy.tabs.sections },
    { id: 'apps', label: copy.tabs.apps },
    ...(mode === 'section' && !group ? [{ id: 'saved', label: copy.tabs.saved } as const] : []),
  ]
  const search = mode === 'block' ? copy.searchBlocks : copy.search
  const handlers = { rows, active, disabled: full, onActivate: handleActivate }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ↑ ↓ Enter from the search box or any row; each row is its own button.
    <div
      className={cn(
        'relative flex min-h-0 flex-col',
        mode === 'block'
          ? 'max-h-[min(30rem,calc(100svh-4rem))]'
          : 'h-[min(30rem,calc(100svh-4rem))]',
      )}
      onKeyDown={handleKeyDown}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
        <Input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(null)
          }}
          placeholder={search}
          aria-label={search}
          className="h-8 rounded-lg px-3 text-caption"
        />
        <div
          role="tablist"
          aria-label={copy.tabsLabel}
          className="flex gap-0.5 rounded-lg bg-muted p-0.5"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => handleTab(t.id)}
              className={cn(
                'flex h-8 flex-1 items-center justify-center rounded-md text-caption font-medium text-muted-foreground transition-[color,background-color,box-shadow] duration-150 hover:text-foreground motion-reduce:transition-none',
                CHROME_FOCUS,
                tab === t.id && SEGMENT_ON,
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {full ? (
          <p
            role="status"
            className="flex gap-2 rounded-lg border border-warning-border bg-warning-soft p-2.5 text-xs leading-[1.0625rem] text-warning"
          >
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
            {copy.limit(MAX_VISIBLE_SECTIONS)}
          </p>
        ) : null}
        {savedTab ? (
          <AddPickerSaved
            {...handlers}
            searching={query.trim() !== ''}
            onAdd={(item) => handleAdd(item)}
          />
        ) : (
          <AddPickerList
            {...handlers}
            generate={mode === 'section' && tab === 'main'}
            grouped={mode === 'block'}
            apps={tab === 'apps'}
            empty={mode === 'block' ? copy.emptyBlocks : copy.empty}
            onToggle={handleToggle}
            onAdd={(item) => handleAdd(item)}
          />
        )}
      </div>
      {footer ? (
        <p className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-xs leading-[1.0625rem] text-muted-foreground">
          <InfoIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{footer}</span>
        </p>
      ) : null}
      {mode === 'section' && preview ? (
        <AddPickerPreview item={preview} disabled={full} onAdd={handleAdd} />
      ) : null}
    </div>
  )
}
