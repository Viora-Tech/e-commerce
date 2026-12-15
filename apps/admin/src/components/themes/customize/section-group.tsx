'use client'

import type { SectionGroup as GroupKey } from '@commerce/core/theme'
import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { SortableList } from '@commerce/ui/sortable'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { customizeContent, sectionSortLabels } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION, LAYER_DROP_LINE } from '@/lib/customize-chrome'
import { type CustomizeDoc, MAIN_ZONE, zoneSections } from '@/lib/customize-doc'
import { sectionName } from '@/lib/customize-insert'
import { layerMatches } from '@/lib/customize-layers'
import { useCustomizePuck } from '@/lib/customize-puck'
import AddSectionPopover from './add-section-popover'
import EmptyTemplate from './empty-template'
import SectionTreeEntry from './section-tree-entry'

type SectionGroupProps = {
  title: string
  /** The header and footer groups show on every page: said in the heading's tooltip. */
  everyPage?: boolean
  zone: string
  group: GroupKey | null
  /** The Layers search: only matching rows show, without drag or "Add section". */
  query: string
}

type Item = { id: string; name: string }

/** Keeps a filtered row's name where it sits with a drag grip (the grip is a 2rem button). */
const NO_HANDLE = <span aria-hidden className="block size-8 shrink-0" />

type Store = Parameters<Parameters<typeof useCustomizePuck>[0]>[0]

/** The rows back from `rowsKey`. */
function itemsOf(key: string): Item[] {
  return (JSON.parse(key) as [string, string][]).map(([id, name]) => ({ id, name }))
}

/** Where a single drag moved one row, from the list before and after it. */
function movedIndexes(before: string[], after: string[]): { from: number; to: number } | null {
  const first = before.findIndex((id, i) => id !== after[i])
  if (first === -1) return null
  let last = before.length - 1
  while (last > first && before[last] === after[last]) last--
  return after[first] === before[last] ? { from: last, to: first } : { from: first, to: last }
}

/**
 * The zone's rows (id and name) as one JSON string: a store selection that only changes
 * when a section is added, removed, moved or renamed, so typing in a setting does not redraw
 * the whole tree (each row follows its own section, `SectionTreeEntry`).
 */
function rowsKey(s: Store, zone: string): string {
  return JSON.stringify(
    zoneSections(s.appState.data as unknown as CustomizeDoc, zone).map((section) => [
      section.props.id,
      sectionName(section, s.config.components[section.type]?.label ?? section.type),
    ]),
  )
}

/**
 * The zone indexes of the sections the search keeps, as one JSON string (`[]` when none),
 * or '' while there is no search.
 */
function matchesKey(s: Store, zone: string, query: string): string {
  if (!query.trim()) return ''
  const labelOf = (type: string) => s.config.components[type]?.label ?? type
  return JSON.stringify(
    zoneSections(s.appState.data as unknown as CustomizeDoc, zone).flatMap((section, i) =>
      layerMatches(section, labelOf, query) ? [i] : [],
    ),
  )
}

/**
 * One block of the Layers tree, Shopify's (Figma "Editor sidebars · Shopify copy", frame 1:
 * "Header", "Template", "Footer"; "On every page" in the heading's tooltip): a 13px semibold heading
 * in sentence case (owner, 5 Dec: never capitals) that folds the group, the sections as draggable rows with an insert line between each pair, and
 * "⊕ Add section" closing the group (opening it in the footer group, as Shopify's).
 */
export default function SectionGroup({ title, everyPage, zone, group, query }: SectionGroupProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const groups = useCopy(customizeContent.groups)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const key = useCustomizePuck((s) => rowsKey(s, zone))
  const matches = useCustomizePuck((s) => matchesKey(s, zone, query))
  const reducedMotion = useReducedMotion()
  const [open, setOpen] = useState(true)
  // The rows on screen when the tree first drew; only rows added later animate in.
  const [initialIds] = useState(() => new Set(itemsOf(key).map((i) => i.id)))

  // Event handlers
  const handleReorder = (next: Item[]) => {
    const moved = movedIndexes(
      items.map((i) => i.id),
      next.map((i) => i.id),
    )
    if (!moved) return
    dispatch({
      type: 'reorder',
      sourceIndex: moved.from,
      destinationIndex: moved.to,
      destinationZone: zone,
    })
    dispatch({ type: 'setUi', ui: { itemSelector: { index: moved.to, zone } } })
  }

  // Early returns
  const shown = matches ? (JSON.parse(matches) as number[]) : null
  if (shown && shown.length === 0) return null

  // Render logic
  const items = itemsOf(key)
  const count = items.length
  // The footer group opens with "Add section" (it adds at the top), as Shopify's.
  const addFirst = group === 'footer'
  // An empty template gets the dashed box with its own Add and AI buttons (frame 36).
  const emptyTemplate = count === 0 && zone === MAIN_ZONE && !shown

  return (
    <section className="flex flex-col border-border px-2 py-2 not-first:border-t not-first:border-border/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open || Boolean(shown)}
        aria-label={copy.groupToggle(title)}
        // "On every page" moved off the heading into its tooltip (Figma "Editor sidebars ·
        // Shopify copy", frame 1: Header, Template, Footer).
        title={everyPage ? `${title} · ${groups.everyPage}` : undefined}
        className={cn(
          'group/heading flex h-7 items-center gap-1 rounded-md px-2 text-left text-caption leading-5 font-semibold text-foreground',
          CHROME_TRANSITION,
          CHROME_FOCUS,
        )}
      >
        <span className="min-w-0 truncate">{title}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'ml-auto size-3 shrink-0 text-muted-foreground transition-[opacity,transform] duration-200 motion-reduce:transition-none',
            open || shown
              ? 'opacity-0 group-hover/heading:opacity-100 group-focus-visible/heading:opacity-100'
              : '-rotate-90',
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open || shown ? (
          <motion.div
            key="rows"
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
            // Room at the top so the first insert line isn't clipped.
            className="-mx-1 overflow-hidden px-1 pt-1.5"
          >
            <div className="flex flex-col gap-0.5">
              {addFirst && !shown ? (
                <AddSectionPopover zone={zone} group={group} index={0} count={count} />
              ) : null}
              {emptyTemplate ? <EmptyTemplate /> : null}
              {count === 0 && !emptyTemplate ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">{copy.empty}</p>
              ) : null}
              {shown ? (
                shown.map((index) => (
                  <SectionTreeEntry
                    key={items[index]?.id ?? index}
                    zone={zone}
                    group={group}
                    index={index}
                    count={count}
                    handle={NO_HANDLE}
                    isNew={false}
                  />
                ))
              ) : (
                <SortableList
                  items={items}
                  onReorder={handleReorder}
                  getTitle={(i) => i.name}
                  labels={sectionSortLabels}
                  className="flex flex-col gap-0.5"
                  itemClassName={LAYER_DROP_LINE}
                  renderItem={(item, { handle }) => {
                    const index = items.indexOf(item)
                    return (
                      <SectionTreeEntry
                        zone={zone}
                        group={group}
                        index={index}
                        count={count}
                        handle={handle}
                        isNew={!initialIds.has(item.id)}
                      />
                    )
                  }}
                />
              )}
              {shown || addFirst || emptyTemplate ? null : (
                <AddSectionPopover zone={zone} group={group} index={count} count={count} />
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  )
}
