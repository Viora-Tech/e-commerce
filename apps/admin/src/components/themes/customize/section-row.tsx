'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { ChevronRight, Eye, EyeOff, Monitor, MoreHorizontal, Smartphone } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { DropdownMenu, DropdownMenuTrigger } from '@commerce/ui/shadcn/dropdown-menu'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import { blockApp } from '@/lib/customize-app-blocks'
import { onRename as onRenameRequest } from '@/lib/customize-canvas-events'
import {
  CHROME_FOCUS,
  CHROME_ROW,
  CHROME_ROW_HOVER,
  CHROME_ROW_SELECTED,
  CHROME_ROW_SELECTED_BUTTON,
  CHROME_ROW_SELECTED_FADE,
  CHROME_ROW_SELECTED_MUTED,
  CHROME_TRANSITION,
} from '@/lib/customize-chrome'
import { copyBlock } from '@/lib/customize-clipboard'
import { revealRow } from '@/lib/customize-layers'
import { sectionHandle } from '@/lib/customize-section-kinds'
import { useStorageScope } from '@/lib/storage-scope'
import LayerName from './layer-name'
import SectionIcon from './section-icon'
import SectionRowMenu from './section-row-menu'

type SectionRowProps = {
  section: TemplateSection
  /** The name shown: the merchant's own (Rename) or the section type's label. */
  name: string
  /** A section's place on the page, read out with its name ("Hero, section 2 of 5", frame 78). */
  place?: { at: number; of: number } | undefined
  /** A nested block's content, shown after the name in muted italic ("Text – Get drops first"). */
  detail?: string | null | undefined
  /** This row is the one picked: filled. False when one of its own items is picked instead. */
  selected: boolean
  /** Something inside it is picked: its name turns medium weight, the row stays unfilled. */
  holdsPicked?: boolean | undefined
  /** Its block is under the pointer on the page: the row lights up as on hover. */
  hovered?: boolean | undefined
  /** The pointer entering (true) or leaving (false) the row, to outline its block on the page. */
  onHover?: ((on: boolean) => void) | undefined
  /** Main sections and the header and footer can only move, hide and be renamed. */
  locked: boolean
  handle: ReactNode
  /** Set when the section holds blocks, so the row gets a show/hide toggle for them. */
  blocksOpen: boolean | null
  /** The one screen it is drawn on ("Show on", frame 87); null: both, or hidden. */
  onlyOn?: 'computer' | 'phone' | null | undefined
  onToggleBlocks: () => void
  onSelect: () => void
  onToggleHidden: () => void
  onDuplicate: () => void
  /** Pastes the copied block after this one; its answer is null when there is none or it may not. */
  pasteAfter?: (() => (() => void) | null) | undefined
  onRename: (name: string) => void
  /** Passed this row's own element, so the caller can collapse it before dispatching. */
  onRemove: (el: HTMLElement | null) => void
  /** "Copy to another page…": a whole section of the page itself. */
  onCopyToPages?: (() => void) | undefined
  /** "Save for reuse": keep a copy in the store's library. */
  onSaveAsSection?: (() => void) | undefined
  /** Set for a nested block: the container's name and moving the block out of it. */
  moveOutLabel?: string | undefined
  onMoveOut?: (() => void) | undefined
  /** One place up or down among its siblings; left out at either end (audit #196). */
  onMoveUp?: (() => void) | undefined
  onMoveDown?: (() => void) | undefined
}

/** The row's eye and ⋯ buttons on a plain row (`CHROME_ROW_SELECTED_BUTTON` on the filled one). */
const OFF_SELECTED = 'text-muted-foreground hover:text-foreground'

/**
 * One section in the tree, Shopify-style: drag handle, glyph, name, the eye
 * (always visible while hidden) and a "more" menu (also on right-click, `section-row-menu.tsx`).
 * Rename (also a double click or F2, Figma frame 54) swaps the name for a box with the name
 * selected: Enter or leaving it saves, Escape cancels, and an empty name goes back to the type's.
 */
export default function SectionRow({
  section,
  name,
  place,
  detail,
  selected,
  holdsPicked = false,
  hovered = false,
  onHover,
  onlyOn = null,
  locked,
  handle,
  blocksOpen,
  onToggleBlocks,
  onSelect,
  onToggleHidden,
  onDuplicate,
  pasteAfter,
  onRename,
  onRemove,
  onCopyToPages,
  onSaveAsSection,
  moveOutLabel,
  onMoveOut,
  onMoveUp,
  onMoveDown,
}: SectionRowProps) {
  // Hooks
  const clipboardCopy = useCopy(customizeContent.clipboard)
  const copy = useCopy(customizeContent.tree)
  const layers = useCopy(customizeLayersContent.rows)
  const showOn = useCopy(customizeContent.showOn.only)
  const storageScope = useStorageScope()
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(name)
  const [menuOpen, setMenuOpen] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Picked anywhere (the canvas, a shortcut): the row scrolls into view in Layers.
  useEffect(() => {
    if (!selected) return
    return revealRow(rowRef.current)
  }, [selected])
  // F2 with this row picked.
  useEffect(() => {
    if (!selected) return
    return onRenameRequest(section.props.id, () => {
      setDraft(name)
      setRenaming(true)
    })
  }, [selected, section.props.id, name])

  // Event handlers
  const handleStartRename = () => {
    setDraft(name)
    setRenaming(true)
  }

  const handleCommit = () => {
    setRenaming(false)
    if (draft.trim() !== name) onRename(draft)
  }

  const handleCopy = () => {
    copyBlock(storageScope, section)
    toast.success(clipboardCopy.copied(name))
  }

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (renaming) return
    e.preventDefault()
    setMenuOpen(true)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleCommit()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setRenaming(false)
    }
  }

  // Render logic
  const hidden = section.props._hidden === true
  const app = blockApp(section.type)
  const OnlyIcon = onlyOn === 'computer' ? Monitor : onlyOn === 'phone' ? Smartphone : null
  const eyeLabel = hidden ? copy.show(name) : copy.hide(name)

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click opens the same menu the row's own "more" button does. */}
      <div
        ref={rowRef}
        data-layer-row=""
        onContextMenu={handleContextMenu}
        onPointerEnter={() => onHover?.(true)}
        onPointerLeave={() => onHover?.(false)}
        className={cn(
          'group gap-0.5 pr-1',
          CHROME_ROW,
          CHROME_TRANSITION,
          selected
            ? CHROME_ROW_SELECTED
            : cn('text-foreground/85', CHROME_ROW_HOVER, hovered && 'bg-muted/60 text-foreground'),
        )}
      >
        <span className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
          {handle}
        </span>
        {blocksOpen === null ? (
          <span aria-hidden className="w-4 shrink-0" />
        ) : (
          <button
            type="button"
            onClick={onToggleBlocks}
            data-layer-toggle=""
            aria-expanded={blocksOpen}
            aria-label={blocksOpen ? copy.hideChildren(name) : copy.showChildren(name)}
            className={cn(
              'flex size-4 shrink-0 items-center justify-center rounded',
              selected ? CHROME_ROW_SELECTED_BUTTON : 'text-muted-foreground hover:text-foreground',
              CHROME_FOCUS,
            )}
          >
            <ChevronRight
              aria-hidden
              className={cn(
                'size-3.5 transition-transform duration-150 motion-reduce:transition-none',
                blocksOpen && 'rotate-90',
              )}
            />
          </button>
        )}
        {renaming ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 pl-0.5">
            <SectionIcon
              type={section.type}
              handle={sectionHandle(section)}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <input
              ref={inputRef}
              // biome-ignore lint/a11y/noAutofocus: the input only exists because Rename was just chosen.
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={handleCommit}
              onKeyDown={handleKeyDown}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={copy.renameLabel(name)}
              maxLength={60}
              aria-describedby={`${section.props.id}-rename`}
              className="h-7 min-w-0 flex-1 rounded-md border-[0.09375rem] border-foreground bg-card px-1.5 text-caption font-normal text-foreground outline-none"
            />
          </span>
        ) : (
          <button
            type="button"
            onClick={onSelect}
            onDoubleClick={handleStartRename}
            data-layer-select=""
            aria-label={place ? layers.place(name, place.at, place.of) : copy.select(name)}
            aria-current={selected ? 'true' : undefined}
            className={cn(
              'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-0.5 text-left',
              CHROME_FOCUS,
              hidden && !selected && 'text-muted-foreground',
            )}
          >
            {/* A plain glyph in the text's colour, as Shopify's (no tinted tile). */}
            <SectionIcon
              type={section.type}
              handle={sectionHandle(section)}
              className={cn(
                'size-4 shrink-0',
                selected ? CHROME_ROW_SELECTED_MUTED : 'text-muted-foreground',
                hidden && 'opacity-50',
              )}
            />
            <span className={cn('truncate', (selected || holdsPicked) && 'font-medium')}>
              <LayerName text={name} />
              {detail ? (
                <span
                  className={cn(
                    'font-normal italic',
                    selected ? CHROME_ROW_SELECTED_MUTED : 'text-muted-foreground',
                  )}
                >
                  {' '}
                  – <LayerName text={detail} />
                </span>
              ) : null}
            </span>
            {app ? (
              <span
                className={cn(
                  'ml-auto max-w-24 shrink-0 truncate rounded px-1.5 text-micro leading-4 font-medium',
                  selected ? 'bg-background/15 text-background' : 'bg-muted text-muted-foreground',
                )}
              >
                {app.name}
              </span>
            ) : null}
            {OnlyIcon && onlyOn ? (
              <span title={showOn[onlyOn]} className={cn('shrink-0 pr-1', app ? null : 'ml-auto')}>
                <OnlyIcon
                  aria-hidden
                  weight="regular"
                  className={cn(
                    'size-3.5',
                    selected ? CHROME_ROW_SELECTED_MUTED : 'text-muted-foreground',
                  )}
                />
                <span className="sr-only">{showOn[onlyOn]}</span>
              </span>
            ) : null}
          </button>
        )}
        {renaming ? null : (
          <div
            className={cn(
              // Overlays the end of the row instead of squeezing the name; the fade
              // matches the row's own background so the name slides under it, and its end
              // keeps the row's round corners.
              'absolute inset-y-0 right-0 items-center rounded-r-lg bg-linear-to-l via-70% to-transparent pr-1 pl-6',
              selected
                ? CHROME_ROW_SELECTED_FADE
                : hovered
                  ? 'from-[color-mix(in_oklab,var(--muted)_60%,var(--card))] via-[color-mix(in_oklab,var(--muted)_60%,var(--card))]'
                  : 'from-card via-card group-hover:from-[color-mix(in_oklab,var(--muted)_60%,var(--card))] group-hover:via-[color-mix(in_oklab,var(--muted)_60%,var(--card))]',
              hidden || menuOpen ? 'flex' : 'hidden group-hover:flex group-focus-within:flex',
            )}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                'size-6 rounded-md',
                selected ? CHROME_ROW_SELECTED_BUTTON : OFF_SELECTED,
              )}
              onClick={onToggleHidden}
              aria-label={eyeLabel}
              title={eyeLabel}
            >
              {hidden ? (
                <EyeOff aria-hidden className="size-3.5" />
              ) : (
                <Eye aria-hidden className="size-3.5" />
              )}
            </Button>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={cn(
                      'size-6 rounded-md',
                      selected ? CHROME_ROW_SELECTED_BUTTON : OFF_SELECTED,
                    )}
                    aria-label={copy.more(name)}
                    title={copy.more(name)}
                  >
                    <MoreHorizontal aria-hidden className="size-3.5" />
                  </Button>
                }
              />
              <SectionRowMenu
                hidden={hidden}
                nameInput={inputRef}
                onRename={handleStartRename}
                onToggleHidden={onToggleHidden}
                onDuplicate={locked ? undefined : onDuplicate}
                onCopy={locked ? undefined : handleCopy}
                // Read as the menu opens: the copy may come from another row or template.
                onPaste={menuOpen ? (pasteAfter?.() ?? undefined) : undefined}
                onMoveUp={onMoveUp}
                onMoveDown={onMoveDown}
                onMoveOut={onMoveOut}
                moveOutLabel={moveOutLabel}
                onCopyToPages={locked ? undefined : onCopyToPages}
                onSaveAsSection={locked ? undefined : onSaveAsSection}
                onRemove={locked ? undefined : () => onRemove(rowRef.current)}
              />
            </DropdownMenu>
          </div>
        )}
      </div>
      {renaming ? (
        <p
          id={`${section.props.id}-rename`}
          className="pb-1 pl-[3.625rem] text-micro leading-4 text-muted-foreground"
        >
          {copy.renameHint}
        </p>
      ) : null}
    </>
  )
}
