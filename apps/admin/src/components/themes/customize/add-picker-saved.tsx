'use client'

import { CUSTOM_SECTION_LIMITS, type CustomSection } from '@commerce/core/theme'
import { Bookmark, MoreHorizontal, Pencil, SearchX, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { PickerItem, PickerRow } from '@/lib/customize-add-picker'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { deleteMySection, renameMySection } from '@/lib/customize-my-sections'
import SavedSectionPicture from './saved-section-picture'

type AddPickerSavedProps = {
  rows: PickerRow[]
  /** The row the pointer or the arrow keys are on. */
  active: string | null
  /** A full page: nothing can be added. */
  disabled: boolean
  /** Nothing listed because of the search, not because nothing is saved. */
  searching: boolean
  onActivate: (key: string) => void
  onAdd: (item: PickerItem) => void
}

/**
 * The Add popover's Saved tab (Figma "Editor sidebars · Shopify copy", frame 89): the store's
 * saved sections, each with its picture, name and the day it was saved. A click adds an
 * independent copy; the ⋯ menu renames it here in the row, or deletes it after a question.
 */
export default function AddPickerSaved({
  rows,
  active,
  disabled,
  searching,
  onActivate,
  onAdd,
}: AddPickerSavedProps) {
  // Hooks
  const copy = useCopy(customizeContent.mySections)
  const add = useCopy(customizeContent.addSection)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<CustomSection | null>(null)
  useEffect(() => {
    if (!active) return
    list.current
      ?.querySelector(`[data-row="${CSS.escape(active)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  // Event handlers
  const handleRename = async (section: CustomSection, value: string) => {
    setRenaming(null)
    const name = value.trim()
    if (!name || name === section.name) return
    try {
      await renameMySection(section.id, name)
    } catch {
      toast.error(copy.renameFailed)
    }
  }

  /** Enter keeps the new name, Escape the old one; neither reaches the list or the popover. */
  const handleRenameKey = (e: KeyboardEvent<HTMLInputElement>, section: CustomSection) => {
    e.stopPropagation()
    if (e.key === 'Enter') void handleRename(section, e.currentTarget.value)
    if (e.key !== 'Escape') return
    e.nativeEvent.stopImmediatePropagation()
    setRenaming(null)
  }

  const handleDelete = async () => {
    if (!deleting) return
    try {
      await deleteMySection(deleting.id)
      toast.success(copy.removed)
    } catch {
      toast.error(copy.removeFailed)
    }
  }

  // Early returns
  if (rows.length === 0) {
    const Icon = searching ? SearchX : Bookmark
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center gap-2 px-4 py-10 text-center">
        <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon aria-hidden className="size-4" />
        </span>
        <p className="text-caption font-medium text-foreground">
          {searching ? add.empty : copy.empty}
        </p>
        <p className="text-xs text-muted-foreground">
          {searching ? add.emptyHint : copy.emptyHint}
        </p>
      </div>
    )
  }

  // Render logic
  return (
    <div
      ref={list}
      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain"
    >
      {rows.map((row) => {
        if (row.kind !== 'item' || row.item.add.kind !== 'saved') return null
        const { item } = row
        const { section } = row.item.add
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: pointing at the row shows its card; the buttons in it act.
          <div
            key={row.key}
            data-row={row.key}
            onMouseEnter={() => onActivate(row.key)}
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-lg pr-1 hover:bg-muted',
              CHROME_TRANSITION,
              row.key === active && 'bg-muted',
            )}
          >
            {renaming === section.id ? (
              <span className="flex min-w-0 flex-1 items-center gap-2.5 p-1.5">
                <SavedSectionPicture section={section} />
                <Input
                  ref={input}
                  defaultValue={section.name}
                  maxLength={CUSTOM_SECTION_LIMITS.name}
                  aria-label={copy.renameLabel(section.name)}
                  onKeyDown={(e) => handleRenameKey(e, section)}
                  onBlur={(e) => void handleRename(section, e.currentTarget.value)}
                  className="h-8 min-w-0 flex-1 px-2 text-caption"
                />
              </span>
            ) : (
              <button
                type="button"
                disabled={disabled}
                aria-label={add.addNamed(item.label)}
                onClick={() => onAdd(item)}
                onFocus={() => onActivate(row.key)}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left disabled:opacity-50',
                  CHROME_FOCUS,
                )}
              >
                <SavedSectionPicture section={section} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-caption font-medium text-foreground">
                    {item.label}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{item.description}</span>
                </span>
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={copy.more(section.name)}
                className={cn(
                  'grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground',
                  CHROME_FOCUS,
                )}
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              {/* After Rename the menu hands focus to the new name's box. */}
              <DropdownMenuContent align="end" finalFocus={() => input.current ?? true}>
                <DropdownMenuItem onClick={() => setRenaming(section.id)}>
                  <Pencil aria-hidden />
                  {copy.rename}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => setDeleting(section)}>
                  <Trash2 aria-hidden />
                  {copy.remove}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      })}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting ? copy.removeTitle(deleting.name) : ''}
        body={copy.removeBody}
        confirmLabel={copy.remove}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </div>
  )
}
