'use client'

import { ChevronDown, CircleAlert, Pencil, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import type { SortableRowState } from '@commerce/ui/sortable'
import type { ReactNode } from 'react'
import { menuEditorContent } from '@/data/menu-editor'
import { type MenuItem, menusContent } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import type { MenuLinkProblem } from './link-problems'
import type { ItemErrors } from './menu-item-check'
import MenuItemEditor from './menu-item-editor'
import MenuTreeLines from './menu-tree-lines'

type MenuRowContentProps = {
  item: MenuItem
  depth: number
  /** The row's surface (landing line, keyboard lift, overlay) comes from the shared sortable. */
  state: SortableRowState
  /** Descendants travelling with a dragged item, shown as a badge on the overlay. */
  carried?: number
  hasChildren: boolean
  collapsed: boolean
  /** The drag handle, with the sortable listeners attached by the caller. */
  grip: ReactNode
  /** From the broken-link check: why this item's link does not work, if it does not. */
  problem?: MenuLinkProblem | undefined
  /** Broken links inside this row while it is closed: a marker instead of opening it. */
  nestedProblems?: number
  /** Open in the inline Label and Link editor. */
  editing?: boolean
  errors?: ItemErrors | undefined
  pickedTitle?: string | undefined
  autoFocus?: boolean
  onToggle?: () => void
  onEdit?: () => void
  onRemove?: () => void
  onChange?: (item: MenuItem, pickedTitle?: string) => void
  onDone?: () => void
}

/** Shopify indents each level 3rem (MENU_INDENT_REM): the card moves right, the lines fill the gap. */
const DEPTH_MARGIN = ['ml-0', 'ml-12', 'ml-24'] as const

/**
 * One menu row, drawn like Shopify's: its own bordered card (2.875rem, 0.5rem corners) with
 * the grip, the collapse chevron, the label (click to edit) and edit and bin buttons that
 * show on hover. While dragged, the row's slot becomes Shopify's drop line (a 0.125rem bar
 * with a ring at its start), and the copy under the pointer lifts with a shadow.
 */
export default function MenuRowContent({
  item,
  depth,
  state,
  carried = 0,
  hasChildren,
  collapsed,
  grip,
  problem,
  nestedProblems = 0,
  editing = false,
  errors,
  pickedTitle,
  autoFocus,
  onToggle,
  onEdit,
  onRemove,
  onChange,
  onDone,
}: MenuRowContentProps) {
  // Hooks
  const { item: itemCopy, editor } = useCopy(menusContent)
  const copy = useCopy(menuEditorContent)

  // Render logic
  const margin = DEPTH_MARGIN[Math.min(depth, DEPTH_MARGIN.length - 1)]
  const overlay = state === 'overlay'
  const problemLabel = !problem
    ? null
    : problem.problem === 'hidden'
      ? editor.linkCheck.hidden
      : problem.redirectTo
        ? editor.linkCheck.redirected(problem.redirectTo)
        : editor.linkCheck.missing

  if (state === 'placeholder') {
    return (
      <div className={cn('relative h-0.5 rounded-full bg-primary', margin)}>
        <span className="absolute -top-1 -left-[0.3125rem] size-2.5 rounded-full border-2 border-primary bg-card" />
      </div>
    )
  }

  return (
    <div className="relative">
      {overlay ? null : <MenuTreeLines depth={depth} />}
      <div
        className={cn(
          'group relative rounded-lg border border-line bg-card',
          margin,
          !editing && !overlay && 'hover:bg-muted/60 focus-within:bg-muted/60',
          overlay && 'opacity-90 shadow-popover',
          state === 'lifted' && 'ring-2 ring-primary',
        )}
      >
        {editing && onChange && onDone && onRemove ? (
          <MenuItemEditor
            item={item}
            pickedTitle={pickedTitle}
            errors={errors}
            grip={grip}
            autoFocus={autoFocus}
            onChange={onChange}
            onDone={onDone}
            onRemove={onRemove}
          />
        ) : (
          <div className="flex min-h-11 items-center pl-1">
            {grip}
            {hasChildren && onToggle && !overlay ? (
              <button
                type="button"
                onClick={onToggle}
                aria-label={collapsed ? itemCopy.expand(item.title) : itemCopy.collapse(item.title)}
                aria-expanded={!collapsed}
                className="mr-1 flex size-6 items-center justify-center rounded-md text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ChevronDown
                  className={cn(
                    'size-4 transition-transform duration-250 ease-[ease] motion-reduce:transition-none',
                    collapsed && '-rotate-90',
                  )}
                />
              </button>
            ) : null}
            <button
              type="button"
              onClick={onEdit}
              disabled={!onEdit}
              aria-label={copy.editItem(item.title)}
              className="min-w-0 flex-1 cursor-pointer truncate rounded-md py-3 pl-1 text-left text-body text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-grabbing"
            >
              {item.title || <span className="text-muted-foreground">{copy.untitled}</span>}
            </button>
            {problemLabel ? (
              <span className="mx-2 flex shrink-0 items-center gap-1 rounded-md bg-destructive/10 px-2 py-0.5 text-caption text-destructive">
                <CircleAlert className="size-3.5" aria-hidden="true" />
                {problemLabel}
              </span>
            ) : null}
            {nestedProblems > 0 && !problemLabel ? (
              <span className="mx-2 flex shrink-0 items-center gap-1 rounded-md bg-destructive/10 px-2 py-0.5 text-caption text-destructive">
                <CircleAlert className="size-3.5" aria-hidden="true" />
                {copy.nestedProblems(nestedProblems)}
              </span>
            ) : null}
            {onEdit && onRemove && !overlay ? (
              <div className="flex shrink-0 items-center gap-0.5 pr-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-lg:opacity-100">
                <Button variant="ghost" size="icon" onClick={onEdit} aria-label={itemCopy.edit}>
                  <Pencil className="size-4" />
                </Button>
                <Button variant="ghost" size="icon" onClick={onRemove} aria-label={itemCopy.remove}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ) : null}
          </div>
        )}
        {overlay && carried > 0 ? (
          <span className="absolute -top-2.5 -right-2.5 flex size-6 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground tabular-nums">
            {carried + 1}
          </span>
        ) : null}
      </div>
    </div>
  )
}
