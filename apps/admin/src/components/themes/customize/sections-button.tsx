'use client'

import { Layers } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type SectionsButtonProps = { onOpen: () => void }

/**
 * On a window under 1024px the left panel is folded away (frame 81): this button over the
 * canvas's corner brings the sections list back, on top of the page.
 */
export default function SectionsButton({ onOpen }: SectionsButtonProps) {
  // Hooks
  const copy = useCopy(customizeContent.tabs)

  // Render logic
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onOpen}
      className="absolute top-3 left-3 z-20 bg-card shadow-card lg:hidden"
    >
      <Layers aria-hidden />
      {copy.sections}
    </Button>
  )
}
