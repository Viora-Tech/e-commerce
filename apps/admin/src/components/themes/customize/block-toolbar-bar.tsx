'use client'

import { SINGLE_SECTIONS } from '@commerce/core/theme'
import { AiIcon, ChevronUpIcon, Copy, Eye, EyeOff, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { registerOverlayPortal } from '@puckeditor/core'
import { motion, useReducedMotion } from 'motion/react'
import { type MouseEvent, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { requestAskAi } from '@/lib/customize-canvas-events'
import { forwardSectionDrag } from '@/lib/customize-canvas-interaction'
import { deleteWithCollapse } from '@/lib/customize-canvas-motion'
import { copyBlock } from '@/lib/customize-clipboard'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { sectionName } from '@/lib/customize-insert'
import { useCustomizePuck } from '@/lib/customize-puck'
import { findBlock, locateBlock, slotOwner, stepActions, zoneItems } from '@/lib/customize-slots'
import { UNZOOMED } from '@/lib/customize-zoom'
import { useStorageScope } from '@/lib/storage-scope'
import { BLOCK_TOOLBAR_FORMAT_SLOT } from './block-toolbar-format'
import BlockToolbarMore from './block-toolbar-more'

type BlockToolbarBarProps = {
  isSelected: boolean
  componentId: string
  componentType: string
}

/*
 * Figma 1229:163 (selected) and 1228:10743 (hovered): the block's name on a tab at the top-left
 * of its outline, and under it a toolbar with "Ask for changes", Duplicate, Hide and Remove (the
 * same order as the real-store overlay, apps/storefront/src/lib/liquid-design-overlay.ts). Puck
 * mounts this overlay in the canvas with the admin's stylesheet, so admin tokens apply and
 * light/dark follow the admin.
 */
// Figma "Editor sidebars · Shopify copy", frame 14: a fully rounded pill with a hairline border
// and a small shadow.
const BAR =
  'pointer-events-auto flex h-9 w-fit items-center gap-0.5 rounded-full border border-border bg-popover p-1 shadow-sm'

// The name tab sits on the outline's top-left corner, square at the bottom like Figma's: dark
// with white words and a thin white ring, like the two-tone outline (vendor-puck.css, the
// real-store overlay's OUTLINE), so it reads on a light or a dark section in either admin mode.
const TAB =
  'inline-flex h-[1.375rem] max-w-[16rem] items-center gap-1 rounded-t-[0.3125rem] bg-neutral-900 px-2 text-xs leading-[1.0625rem] font-medium whitespace-nowrap text-white ring-1 ring-white'

// `!`: the bar sits in the store's page, whose unlayered `button` styles beat Tailwind (#906).
const TOOL =
  'flex size-7 shrink-0 items-center justify-center rounded-full border-0! bg-transparent! p-0! text-foreground/80! transition-colors duration-150 hover:bg-accent! hover:text-foreground! focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none'

const ASK =
  'flex h-7 shrink-0 items-center gap-1.5 rounded-full border-0! bg-transparent! px-2! text-xs font-medium text-foreground! transition-colors duration-150 hover:bg-accent! focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none'

const SEPARATOR = 'mx-0.5 h-4 w-px shrink-0 bg-border'

/**
 * The one floating toolbar on the Customize canvas, mounted by `BlockToolbar` (Puck's
 * `componentOverlay` override) only for the hovered and the selected block, so the document
 * subscription below is one or two per canvas rather than one per block.
 *
 * - Selected: the name tab (also the handle that drags a section; "select container" beside it
 *   for a block inside a layout block, and Puck's text formatting while text is edited), and
 *   under the block the toolbar: Ask for changes (the AI panel aimed at this block), Duplicate,
 *   Hide, Remove, then a "more" menu (move up/down, copy). Moves use the same Puck actions as
 *   the Sections tree and Alt+Up/Down, so undo covers them and the block stays selected.
 * - Hovered: the name tab only.
 *
 * Both stick to the canvas edges while a tall block scrolls under them.
 */
export default function BlockToolbarBar({
  isSelected,
  componentId,
  componentType,
}: BlockToolbarBarProps) {
  // Hooks
  const copy = useCopy(customizeContent)
  const storageScope = useStorageScope()
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const components = useCustomizePuck((s) => s.config.components)
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const reducedMotion = useReducedMotion()
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const [tab, setTab] = useState<HTMLDivElement | null>(null)
  // Marks the bar and the name tab as Puck chrome: pressing their buttons neither drags the
  // block nor counts as a click on the canvas (which would clear the selection).
  useEffect(() => (bar ? registerOverlayPortal(bar, { disableDrag: true }) : undefined), [bar])
  useEffect(() => (tab ? registerOverlayPortal(tab, { disableDrag: true }) : undefined), [tab])
  // The name tab is the one place a section is picked up on the canvas: its press is handed to
  // the section (lib/customize-canvas-interaction). Same capture phase as the portal's guard
  // above, which keeps the press itself from reaching the section.
  useEffect(() => {
    if (!tab) return
    const handlePointerDown = (e: PointerEvent) => {
      // The tab is in the canvas frame, whose elements are not this window's `Element`.
      const target = e.target as Element | null
      if (target?.closest?.('[data-section-grip]')) forwardSectionDrag(e, componentId)
    }
    tab.addEventListener('pointerdown', handlePointerDown, true)
    return () => tab.removeEventListener('pointerdown', handlePointerDown, true)
  }, [tab, componentId])

  // Helpers
  const labelOf = (type: string): string => components[type]?.label ?? type

  // Event handlers
  const handleMove = (step: -1 | 1) => {
    const located = locateBlock(data, componentId)
    if (!located) return
    const count = zoneItems(data, located.zone).length
    for (const action of stepActions(located.zone, located.index, count, step)) dispatch(action)
  }
  const handleSelectParent = () => {
    const located = locateBlock(data, componentId)
    const owner = located ? slotOwner(data, located.zone) : null
    if (owner)
      dispatch({ type: 'setUi', ui: { itemSelector: { index: owner.index, zone: owner.zone } } })
  }
  const handleDuplicate = () => {
    const located = locateBlock(data, componentId)
    if (located)
      dispatch({ type: 'duplicate', sourceIndex: located.index, sourceZone: located.zone })
  }
  const handleRemove = (e: MouseEvent<HTMLButtonElement>) => {
    const located = locateBlock(data, componentId)
    if (!located) return
    const el = e.currentTarget.ownerDocument.querySelector<HTMLElement>(
      `[data-puck-component="${componentId}"]`,
    )
    deleteWithCollapse(dispatch, located, el, reducedMotion === true)
  }
  const handleToggleHidden = () => {
    const located = locateBlock(data, componentId)
    const block = findBlock(data, componentId)
    if (!located || !block) return
    dispatch({
      type: 'replace',
      destinationIndex: located.index,
      destinationZone: located.zone,
      data: { ...block, props: { ...block.props, _hidden: block.props._hidden !== true } },
    })
  }
  const handleCopy = () => {
    const block = findBlock(data, componentId)
    if (!block) return
    copyBlock(storageScope, block)
    toast.success(copy.clipboard.copied(sectionName(block, labelOf(block.type))))
  }

  // Early returns
  const located = locateBlock(data, componentId)
  if (!located) return null

  // Render logic
  const block = findBlock(data, componentId)
  const typeLabel = labelOf(componentType)
  const label = block ? sectionName(block, typeLabel) : typeLabel
  const locked = SINGLE_SECTIONS.has(componentType)
  const hidden = block?.props._hidden === true
  const { zone, index } = located
  const count = zoneItems(data, zone).length
  const owner = slotOwner(data, zone)
  const ownerBlock = owner ? findBlock(data, owner.id) : null
  const ownerLabel = ownerBlock ? sectionName(ownerBlock, labelOf(ownerBlock.type)) : null
  const fade = {
    initial: reducedMotion ? false : { opacity: 0, y: 4 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: reducedMotion ? 0 : 0.15, ease: 'easeOut' as const },
  }

  return (
    <>
      {/* A band from the tab's height above the block to the block's bottom edge (on screen, at
          any canvas zoom): the tab rests on the block's top-left edge and the toolbar floats over
          the page at the block's bottom, each sticking to the canvas edge while the block
          scrolls. Nothing hangs below the block, so the last section leaves no empty strip under
          the page (Shopify's toolbar floats over the page too). The tab and bar undo the canvas
          zoom (`UNZOOMED`). */}
      <div className="pointer-events-none absolute inset-x-0 -top-[calc(1.375rem/var(--canvas-zoom,1))] bottom-0 flex flex-col justify-between">
        <motion.div
          ref={isSelected ? setTab : undefined}
          {...fade}
          // A click that reached Puck's canvas would clear the selection and close the bar.
          onClick={(e) => e.stopPropagation()}
          className={cn('sticky top-0 flex w-fit items-end gap-1', UNZOOMED)}
        >
          <span
            {...(isSelected && !locked ? { 'data-section-grip': '' } : {})}
            title={isSelected && !locked ? copy.toolbar.drag(label) : undefined}
            className={cn(
              TAB,
              isSelected && 'pointer-events-auto',
              isSelected && !locked && 'cursor-grab active:cursor-grabbing',
            )}
          >
            <span className="truncate">{label}</span>
          </span>
          {isSelected && owner && ownerLabel ? (
            <button
              type="button"
              onClick={handleSelectParent}
              aria-label={copy.toolbar.selectParent(ownerLabel)}
              title={copy.toolbar.selectParent(ownerLabel)}
              className={cn(TOOL, 'pointer-events-auto mb-0.5 size-5 bg-popover!')}
            >
              <ChevronUpIcon aria-hidden weight="regular" className="size-3.5" />
            </button>
          ) : null}
          {/* Puck's B/I/U plus link and clear formatting land here while text is edited. */}
          {isSelected ? (
            <span
              {...{ [BLOCK_TOOLBAR_FORMAT_SLOT]: '' }}
              className="glass-popover pointer-events-auto mb-0.5 flex items-center gap-0.5 rounded-[0.5rem] border border-glass-border p-0.5 empty:hidden"
            />
          ) : null}
        </motion.div>
        {isSelected ? (
          <motion.div
            ref={setBar}
            onClick={(e) => e.stopPropagation()}
            role="toolbar"
            aria-label={copy.toolbar.label(label)}
            {...fade}
            className={cn(BAR, UNZOOMED, 'sticky bottom-1.5 self-center')}
          >
            <button
              type="button"
              onClick={() => requestAskAi({ blockId: componentId, label })}
              aria-label={copy.toolbar.askAi(label)}
              title={copy.toolbar.askAi(label)}
              className={ASK}
            >
              <AiIcon aria-hidden weight="regular" className="size-3.5 text-foreground" />
              {copy.toolbar.askForChanges}
            </button>
            <span aria-hidden className={SEPARATOR} />
            {locked ? null : (
              <button
                type="button"
                onClick={handleDuplicate}
                aria-label={copy.tree.duplicate(label)}
                title={copy.tree.duplicate(label)}
                className={TOOL}
              >
                <Copy aria-hidden weight="regular" className="size-4" />
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleHidden}
              aria-label={hidden ? copy.toolbar.showNamed(label) : copy.toolbar.hideNamed(label)}
              title={hidden ? copy.toolbar.showNamed(label) : copy.toolbar.hideNamed(label)}
              className={TOOL}
            >
              {hidden ? (
                <Eye aria-hidden weight="regular" className="size-4" />
              ) : (
                <EyeOff aria-hidden weight="regular" className="size-4" />
              )}
            </button>
            {locked ? null : (
              <button
                type="button"
                onClick={handleRemove}
                aria-label={copy.tree.remove(label)}
                title={copy.tree.remove(label)}
                className={cn(TOOL, 'text-danger! hover:bg-danger-soft! hover:text-danger!')}
              >
                <Trash2 aria-hidden weight="regular" className="size-4" />
              </button>
            )}
            <BlockToolbarMore
              label={label}
              onMoveUp={index > 0 ? () => handleMove(-1) : null}
              onMoveDown={index < count - 1 ? () => handleMove(1) : null}
              onCopy={handleCopy}
            />
          </motion.div>
        ) : null}
      </div>
    </>
  )
}
