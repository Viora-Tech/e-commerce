'use client'

import {
  Copy,
  Eye,
  EyeOff,
  FacebookLogo,
  InstagramLogo,
  MoreHorizontal,
  Trash2,
  WhatsappLogo,
  XLogo,
  YoutubeLogo,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  CHROME_FOCUS,
  CHROME_ROW,
  CHROME_ROW_HOVER,
  CHROME_ROW_SELECTED,
  CHROME_ROW_SELECTED_BUTTON,
  CHROME_ROW_SELECTED_MUTED,
  CHROME_TRANSITION,
} from '@/lib/customize-chrome'
import { revealRow } from '@/lib/customize-layers'
import type { LiquidBlockRow } from '@/lib/customize-liquid-tree'
import SectionIcon from './section-icon'

type LayerItemRowProps = {
  row: LiquidBlockRow
  /** The drag handle from the sortable list. */
  handle: ReactNode
  active: boolean
  /** The section the item belongs to: its glyph stands in when the item has no picture of its own. */
  parentType: string
  parentHandle?: string | undefined
  /** Duplicate is offered only while another block of the list may be added. */
  canDuplicate: boolean
  onSelect: () => void
  onToggleHidden: () => void
  onDuplicate: () => void
  onRemove: () => void
}

/** A social link's platform as its logo, the way the store draws it. */
const PLATFORM_LOGOS: Record<string, typeof InstagramLogo> = {
  instagram: InstagramLogo,
  youtube: YoutubeLogo,
  whatsapp: WhatsappLogo,
  facebook: FacebookLogo,
  twitter: XLogo,
}

const ICON_BUTTON = cn(
  'flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground',
  CHROME_FOCUS,
)

/**
 * One list item (an imported section's block, or a social link, slide or payment method of our
 * own sections) in Layers, laid out like a block's row: drag handle, a picture (a social link's
 * logo, else its section's glyph) at the same indent as block glyphs, its title, then hide and a ⋯ menu that show on hover.
 * While the menu is open the buttons stay shown: hidden with the hover gone, the trigger would
 * lose its box and the menu would jump to the corner of the screen before an item is clicked.
 */
export default function LayerItemRow({
  row,
  handle,
  active,
  parentType,
  parentHandle,
  canDuplicate,
  onSelect,
  onToggleHidden,
  onDuplicate,
  onRemove,
}: LayerItemRowProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const toolbar = useCopy(customizeContent.toolbar)
  const [menuOpen, setMenuOpen] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  // Picked on the canvas: the row scrolls into view in Layers.
  useEffect(() => {
    if (!active) return
    return revealRow(rowRef.current)
  }, [active])

  // Event handlers
  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    setMenuOpen(true)
  }

  // Render logic
  const eyeLabel = row.hidden ? copy.showBlock(row.title) : copy.hideBlock(row.title)
  const Logo = row.glyph ? PLATFORM_LOGOS[row.glyph] : undefined

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: right-click opens the same menu the row's own "more" button does.
    <div
      ref={rowRef}
      onContextMenu={handleContextMenu}
      className={cn(
        'group/block gap-0.5 pr-1',
        CHROME_ROW,
        active ? CHROME_ROW_SELECTED : CHROME_ROW_HOVER,
        menuOpen && !active && 'bg-muted/60',
        CHROME_TRANSITION,
      )}
    >
      <span className="opacity-0 transition-opacity duration-150 group-hover/block:opacity-100 focus-within:opacity-100">
        {handle}
      </span>
      {/* Where a block's open/close chevron sits, so the picture lines up with block glyphs. */}
      <span aria-hidden className="w-4 shrink-0" />
      <button
        type="button"
        onClick={onSelect}
        aria-label={copy.selectBlock(row.title)}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-0.5 text-left',
          active ? '' : row.hidden ? 'text-muted-foreground/70' : 'text-foreground/85',
          CHROME_FOCUS,
        )}
      >
        {Logo ? (
          <span
            aria-hidden
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-foreground [&>svg]:size-3.5',
              row.hidden && 'opacity-50 grayscale',
            )}
          >
            <Logo aria-hidden />
          </span>
        ) : (
          <SectionIcon
            type={parentType}
            handle={parentHandle}
            className={cn(
              'size-4 shrink-0',
              active ? CHROME_ROW_SELECTED_MUTED : 'text-muted-foreground',
              row.hidden && 'opacity-50',
            )}
          />
        )}
        <span className="truncate">{row.title}</span>
        {row.typeName ? (
          <span
            className={cn(
              'truncate italic',
              active ? CHROME_ROW_SELECTED_MUTED : 'text-muted-foreground',
            )}
          >
            – {row.typeName}
          </span>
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
          className={cn(ICON_BUTTON, active && CHROME_ROW_SELECTED_BUTTON)}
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
                className={cn(ICON_BUTTON, active && CHROME_ROW_SELECTED_BUTTON)}
              >
                <MoreHorizontal aria-hidden className="size-3.5" />
              </button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-44">
            {canDuplicate ? (
              <DropdownMenuItem onClick={onDuplicate}>
                <Copy aria-hidden />
                {copy.duplicateBlock}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={onToggleHidden}>
              {row.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
              {row.hidden ? toolbar.show : toolbar.hide}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onRemove}>
              <Trash2 aria-hidden />
              {copy.removeItem}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  )
}
