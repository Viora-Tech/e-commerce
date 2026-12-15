'use client'

import type { SectionGroup } from '@commerce/core/theme'
import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  CHROME_FOCUS,
  CHROME_ROW_HOVER,
  CHROME_TRANSITION,
  LAYER_ADD_ROW,
} from '@/lib/customize-chrome'
import AddPicker from './add-picker'
import LayerAddIcon from './layer-add-icon'

type AddSectionPopoverProps = {
  /** Puck zone the section lands in. */
  zone: string
  /** Header and footer groups only take their own sections. */
  group: SectionGroup | null
  /** Position in the zone the new section takes. */
  index: number
  count: number
  /**
   * `row` is the "+ Add section" row closing each group; `line` is the thin
   * insert line between two rows, which only shows on hover or focus.
   */
  variant?: 'row' | 'line'
  /** Inside a container's slot: reads "Add block" rather than "Add section". */
  slot?: boolean | undefined
  /**
   * Set at the deepest nesting level: the slot's "Add block" row is greyed, opens nothing and
   * shows this as its tooltip.
   */
  disabledReason?: string | undefined
}

/**
 * The Layers tree's "+" points: the Add popover (Figma 1231:163) beside the row, the tree still in
 * view, inserting at `index`. Inside a section's slot it adds blocks (Blocks | Apps).
 */
export default function AddSectionPopover({
  zone,
  group,
  index,
  count,
  variant = 'row',
  slot = false,
  disabledReason,
}: AddSectionPopoverProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const [open, setOpen] = useState(false)

  // Early returns
  if (disabledReason && variant === 'row') {
    return (
      <button
        type="button"
        aria-disabled
        title={disabledReason}
        aria-label={`${copy.addToSlot}. ${disabledReason}`}
        className={cn(LAYER_ADD_ROW, CHROME_FOCUS)}
      >
        <LayerAddIcon />
        {copy.addToSlot}
      </button>
    )
  }
  if (disabledReason) return null

  // Render logic
  const trigger =
    variant === 'line' ? (
      <button
        type="button"
        aria-label={slot ? copy.addToSlotHere : copy.insertHere}
        title={slot ? copy.addToSlotHere : copy.insertHere}
        className={cn(
          // A 0.5rem band straddling the gap above a row (Shopify): a thin line from the
          // row's icon column, its ⊕ centred, fading in while the pointer is in the band, it
          // has focus or the popover is open. Absolute, so nothing moves.
          'group/insert absolute right-1 left-[3.375rem] -top-[0.3125rem] z-20 flex h-2 items-center rounded-full outline-none',
          'focus-visible:[&>*]:opacity-100 data-[popup-open]:[&>*]:opacity-100 hover:[&>*]:opacity-100',
        )}
      >
        <span className="h-px flex-1 bg-foreground opacity-0 transition-opacity duration-150 motion-reduce:transition-none" />
        <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-card text-foreground opacity-0 ring-1 ring-foreground transition-opacity duration-150 motion-reduce:transition-none">
          <Plus aria-hidden className="size-3" />
        </span>
        <span className="h-px flex-1 bg-foreground opacity-0 transition-opacity duration-150 motion-reduce:transition-none" />
      </button>
    ) : slot ? (
      // A container's first row (Shopify): "⊕ Add block" right under its name.
      <button type="button" className={cn(LAYER_ADD_ROW, CHROME_FOCUS)}>
        <LayerAddIcon />
        {copy.addToSlot}
      </button>
    ) : (
      // A group's "⊕ Add section" (Figma "Editor sidebars · Shopify copy", frame 1): the ringed
      // plus and the words muted, foreground on hover, lined up with the rows' glyphs.
      <button
        type="button"
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-lg pl-[3.25rem] text-left text-caption font-normal text-muted-foreground data-[popup-open]:bg-muted/60 data-[popup-open]:text-foreground',
          CHROME_ROW_HOVER,
          CHROME_TRANSITION,
          CHROME_FOCUS,
        )}
      >
        <LayerAddIcon />
        {copy.add}
      </button>
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      {/* Sections: 40rem beside the list (frame 15); blocks: 17rem under the row (frame 16). */}
      <PopoverContent
        align="start"
        side={slot ? 'bottom' : 'right'}
        sideOffset={slot ? 4 : 12}
        collisionPadding={16}
        className={cn(
          'gap-0 overflow-hidden p-0',
          slot ? 'w-68 max-w-[calc(100vw-2rem)]' : 'w-[min(40rem,calc(100vw-2rem))]',
        )}
      >
        <AddPicker
          mode={slot ? 'block' : 'section'}
          zone={zone}
          group={group}
          index={index}
          count={count}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
