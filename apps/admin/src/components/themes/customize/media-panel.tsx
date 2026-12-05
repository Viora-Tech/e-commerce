'use client'

import { ImageIcon } from '@commerce/ui/icons'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

/**
 * The rail's Media panel, for now a placeholder: the store's pictures to drag onto the page
 * (Figma 682:82056) come in a later batch. Image settings still pick pictures meanwhile.
 */
export default function MediaPanel() {
  // Hooks
  const copy = useCopy(customizeContent.panels)

  // Render logic
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-[0.625rem] bg-muted text-muted-foreground [&_svg]:size-5">
        <ImageIcon aria-hidden weight="duotone" />
      </span>
      <p className="text-body text-muted-foreground">{copy.mediaSoon}</p>
    </div>
  )
}
