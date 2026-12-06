'use client'

import { Popover, PopoverContent } from '@commerce/ui/shadcn/popover'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { groupForZone } from '@/lib/customize-insert'
import type { InsertRequest } from '@/lib/customize-insert-context'
import { useCustomizePuck } from '@/lib/customize-puck'
import { zoneItems } from '@/lib/customize-slots'
import AddPicker from './add-picker'

/** Keeps the chosen side and slides the popover to stay on screen. */
const SLIDE = { side: 'shift', align: 'shift', fallbackAxisSide: 'none' } as const

type AddSectionAnchoredProps = {
  request: InsertRequest | null
  onClose: () => void
}

/**
 * The Add popover for a "+" that is not a Layers row: the "Add section" pill on the canvas (in
 * the preview frame or the real store page), the rail's "+" and the `/` key. It opens beside the
 * box the request names, measured in the admin's viewport, since a popover cannot be anchored to
 * an element inside a frame.
 */
export default function AddSectionAnchored({ request, onClose }: AddSectionAnchoredProps) {
  // Hooks
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)

  // Render logic
  const count = request ? zoneItems(data, request.zone).length : 0
  const box = request?.anchor
  const anchor = box
    ? { getBoundingClientRect: () => new DOMRect(box.x, box.y, box.width, box.height) }
    : null

  return (
    <Popover open={request !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {request && anchor ? (
        <PopoverContent
          anchor={anchor}
          align={request.side === 'right' ? 'start' : 'center'}
          side={request.side ?? 'bottom'}
          sideOffset={8}
          collisionPadding={16}
          // Under the pill where it fits; else slid up over it, never off to one side.
          collisionAvoidance={SLIDE}
          className="w-[min(41rem,calc(100vw-2rem))] gap-0 overflow-hidden p-0"
        >
          <AddPicker
            mode="section"
            zone={request.zone}
            group={groupForZone(request.zone)}
            index={request.index}
            count={count}
            onDone={onClose}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
