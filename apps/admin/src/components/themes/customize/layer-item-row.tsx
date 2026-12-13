'use client'

import { Copy, Eye, EyeOff, MoreHorizontal, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_ROW_HOVER, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { revealRow } from '@/lib/customize-layers'
import type { LiquidBlockRow } from '@/lib/customize-liquid-tree'

type LayerItemRowProps = {
  row: LiquidBlockRow
  /** The drag handle from the sortable list. */
  handle: ReactNode
  active: boolean
  /** Duplicate is offered only while another block of the list may be added. */
  canDuplicate: boolean
  onSelect: () => void
  onToggleHidden: () => void
  onDuplicate: () => void
  onRemove: () => void
}

const ICON_BUTTON = cn(
  'flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground',
  CHROME_FOCUS,
)

/**
 * One list item (an imported section's block, or a social link, slide or payment method of our
 * own sections) in Layers: drag handle, its title, then hide and a ⋯ menu that show on hover.
 * While the menu is open the buttons stay shown: hidden with the hover gone, the trigger would
 * lose its box and the menu would jump to the corner of the screen before an item is clicked.
 */
export default function LayerItemRow({
  row,
  handle,
  active,
  canDuplicate,
  onSelect,
  onToggleHidden,
  onDuplicate,
  onRemove,
}: LayerItemRowProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const [menuOpen, setMenuOpen] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  // Picked on the canvas: the row scrolls into view in Layers.
  useEffect(() => {
    if (!active) return
    return revealRow(rowRef.current)
  }, [active])

  // Render logic
  const eyeLabel = row.hidden ? copy.showBlock(row.title) : copy.hideBlock(row.title)

  return (
    <div
      ref={rowRef}
      className={cn(
        'group/block relative flex h-8 items-center gap-1 rounded-lg pr-1',
        active ? 'bg-primary/10' : CHROME_ROW_HOVER,
        menuOpen && !active && 'bg-muted/60',
        CHROME_TRANSITION,
      )}
    >
      <span className="flex w-5 shrink-0 justify-center opacity-0 group-hover/block:opacity-100 group-focus-within/block:opacity-100">
        {handle}
      </span>
      <button
        type="button"
        onClick={onSelect}
        aria-label={copy.selectBlock(row.title)}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-1 text-left text-caption font-normal',
          row.hidden ? 'text-muted-foreground/70' : 'text-foreground/85',
          CHROME_FOCUS,
        )}
      >
        <span className="truncate">{row.title}</span>
        {row.typeName ? (
          <span className="truncate text-muted-foreground italic">– {row.typeName}</span>
        ) : null}
      </button>
      <span
        className={cn(
          'shrink-0 items-center gap-0.5',
          row.hidden || menuOpen
            ? 'flex'
            : 'hidden group-hover/block:flex group-focus-within/block:flex',
        )}
      >
        <button
          type="button"
          onClick={onToggleHidden}
          aria-label={eyeLabel}
          title={eyeLabel}
          className={ICON_BUTTON}
        >
          {row.hidden ? (
            <EyeOff aria-hidden className="size-3.5" />
          ) : (
            <Eye aria-hidden className="size-3.5" />
          )}
        </button>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={copy.blockMore(row.title)}
                title={copy.blockMore(row.title)}
                className={ICON_BUTTON}
              >
                <MoreHorizontal aria-hidden className="size-3.5" />
              </button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-36">
            {canDuplicate ? (
              <DropdownMenuItem onClick={onDuplicate}>
                <Copy aria-hidden />
                {copy.duplicateBlock}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem variant="destructive" onClick={onRemove}>
              <Trash2 aria-hidden />
              {copy.removeBlock(row.title)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  )
}
