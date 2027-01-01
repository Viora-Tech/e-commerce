'use client'

import { appStoreUrl } from '@commerce/config/site'
import { AiIcon, ChevronDown, ChevronRight, Plus, Puzzle, SearchX } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Fragment, useEffect, useRef } from 'react'
import AppLogo from '@/components/apps/app-logo'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { PickerItem, PickerRow } from '@/lib/customize-add-picker'
import { CHROME_FOCUS, CHROME_GROUP_LABEL, CHROME_TRANSITION } from '@/lib/customize-chrome'
import SectionIcon from './section-icon'

type AddPickerListProps = {
  rows: PickerRow[]
  /** The row the pointer or the arrow keys are on. */
  active: string | null
  /** The Sections tab: Shopify's "Generate" entry at the foot of the list. */
  generate: boolean
  /** Blocks: every group open under a small grey label, not a folding row. */
  grouped: boolean
  /** The Apps tab: an empty list points to the App Store. */
  apps: boolean
  /** A full page: nothing can be added. */
  disabled: boolean
  empty: string
  onActivate: (key: string) => void
  onToggle: (categoryId: string) => void
  onAdd: (item: PickerItem) => void
}

const ROW = cn(
  'flex h-8 w-full shrink-0 items-center gap-2 rounded-lg px-2 text-left text-caption font-normal',
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

/**
 * The Add popover's list (Figma "Editor sidebars · Shopify copy", frames 15 and 16): folding
 * groups by name with a chevron on the right (Blocks: small grey group labels, all open), and
 * under an open one its rows by name in sentence case (Build your own with a small label over
 * each part), each with its small glyph and a "+" on the hovered row, which turns grey. A search
 * lists the matches flat. Pointing at a row previews it; the active row scrolls into view.
 */
export default function AddPickerList({
  rows,
  active,
  generate,
  grouped,
  apps,
  disabled,
  empty,
  onActivate,
  onToggle,
  onAdd,
}: AddPickerListProps) {
  // Hooks
  const copy = useCopy(customizeContent.addSection)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    list.current
      ?.querySelector(`[data-row="${CSS.escape(active)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  // Render logic
  const emptyState = apps ? (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="flex size-8 items-center justify-center rounded-lg bg-chart-2/14 text-chart-2">
        <Puzzle aria-hidden weight="regular" className="size-4" />
      </span>
      <p className="text-caption font-medium text-foreground">{copy.appsEmpty.title}</p>
      <p className="text-xs text-muted-foreground">{copy.appsEmpty.body}</p>
      <a
        href={appStoreUrl()}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm text-xs font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
      >
        {copy.appsEmpty.link}
      </a>
    </div>
  ) : (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <SearchX aria-hidden className="size-4" />
      </span>
      <p className="text-caption font-medium text-foreground">{empty}</p>
      <p className="text-xs text-muted-foreground">{copy.emptyHint}</p>
    </div>
  )

  return (
    <div
      ref={list}
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain',
        disabled && 'opacity-50',
      )}
      inert={disabled}
    >
      {rows.length === 0 ? emptyState : null}
      {rows.map((row) => {
        const isActive = row.key === active
        if (row.kind === 'category' && grouped) {
          return (
            <p
              key={row.key}
              data-row={row.key}
              className={cn(CHROME_GROUP_LABEL, 'mt-1 px-2 pt-1')}
            >
              {row.category.title}
            </p>
          )
        }
        if (row.kind === 'category') {
          return (
            <button
              key={row.key}
              data-row={row.key}
              type="button"
              aria-expanded={row.open}
              aria-label={row.category.title}
              title={copy.toggleGroup(row.category.title)}
              onClick={() => onToggle(row.category.id)}
              onMouseEnter={() => onActivate(row.key)}
              className={cn(ROW, 'font-semibold text-foreground', isActive && 'bg-muted')}
            >
              {row.category.app ? (
                <AppLogo id={row.category.app.id} icon={row.category.app.icon} size={20} />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{row.category.title}</span>
              {row.open ? (
                <ChevronDown
                  aria-hidden
                  className="size-3.5 shrink-0 rotate-180 text-muted-foreground"
                />
              ) : (
                <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              )}
            </button>
          )
        }
        const button = (
          <button
            key={row.key}
            data-row={row.key}
            type="button"
            data-active={isActive || undefined}
            aria-label={copy.addNamed(
              row.detail ? `${row.item.label}, ${row.detail}` : row.item.label,
            )}
            title={row.detail}
            onClick={() => onAdd(row.item)}
            onMouseEnter={() => onActivate(row.key)}
            onFocus={() => onActivate(row.key)}
            className={cn(ROW, 'group/item text-foreground hover:bg-muted', isActive && 'bg-muted')}
          >
            <SectionIcon
              type={row.item.type}
              handle={row.item.handle}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate">
              {row.item.label}
              {/* Several matches with this name: a few words on what each one is. */}
              {row.detail ? (
                <span className="ml-1.5 text-xs text-muted-foreground">{row.detail}</span>
              ) : null}
            </span>
            {/* Figma 1231:163: the hovered row's "+" at the right edge; the whole row adds. */}
            <span
              aria-hidden
              data-row-add
              className={cn(
                'grid size-6 shrink-0 place-items-center rounded-md text-foreground opacity-0 group-hover/item:opacity-100 hover:bg-background',
                isActive && 'opacity-100',
              )}
            >
              <Plus className="size-4" />
            </span>
          </button>
        )
        if (!row.label) return button
        return (
          <Fragment key={row.key}>
            <p className={cn(CHROME_GROUP_LABEL, 'mt-1 shrink-0 px-2 pt-1')}>{row.label}</p>
            {button}
          </Fragment>
        )
      })}
      {generate ? (
        <button
          type="button"
          disabled
          className={cn(ROW, 'mt-auto text-foreground disabled:cursor-not-allowed')}
        >
          <AiIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{copy.generate.label}</span>
          <span className="rounded-md border border-border px-1.5 text-micro leading-4 font-medium text-muted-foreground">
            {copy.generate.soon}
          </span>
        </button>
      ) : null}
    </div>
  )
}
