'use client'

import { ImageIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import type { PickerItem } from '@/lib/customize-add-picker'
import LiveSectionPreview from './live-section-preview'

type AddBlockPreviewProps = {
  /** The row under the pointer or keyboard; the first item until there is one. */
  item: PickerItem | null
  className?: string
}

/**
 * Blocks with no look of their own when added: a line, a gap, or a group that starts empty.
 * They show "No preview available" rather than a sample-filled stand-in.
 */
const NO_LOOK = /(^|Blocks)(Divider|Spacer|Group)$/

/**
 * The block picker's preview pane, as in Shopify's: the hovered block drawn alone at its own
 * width, enlarged and centred on the editor's muted background, with no name or Add button under
 * it (a row click adds it). Blocks without a look, and ones that cannot draw alone, say "No
 * preview available".
 */
export default function AddBlockPreview({ item, className }: AddBlockPreviewProps) {
  // Hooks
  const copy = useCopy(customizeLayersContent.blockPreview)

  // Render logic
  const type = item?.add.kind === 'type' ? item.add.type : null
  const none = (
    <div className="flex size-full flex-col items-center justify-center gap-2 text-muted-foreground">
      <ImageIcon aria-hidden className="size-5" />
      <p className="text-caption">{copy.none}</p>
    </div>
  )
  let body = none
  if (!item) body = <p className="m-auto text-xs text-muted-foreground">{copy.hint}</p>
  else if (type && !NO_LOOK.test(type))
    body = (
      <LiveSectionPreview
        key={type}
        type={type}
        fit="block"
        fallback={none}
        className="size-full"
      />
    )

  return (
    <div className={cn('min-h-0 p-3', className)}>
      <div className="flex size-full overflow-hidden rounded-lg bg-muted">{body}</div>
    </div>
  )
}
