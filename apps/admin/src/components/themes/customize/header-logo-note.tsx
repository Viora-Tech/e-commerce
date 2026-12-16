'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { usePanelOpener } from '@/lib/customize-panel'

/**
 * Under the Header's settings (Figma "Editor sidebars · Shopify copy", frame 42): the logo is not
 * a setting of the section, so a link opens Theme settings, where Logo and favicon is.
 */
export default function HeaderLogoNote() {
  // Hooks
  const copy = useCopy(customizeContent.header)
  const openPanel = usePanelOpener()

  // Render logic
  return (
    <div className="border-t border-border pt-3.5">
      <Button
        type="button"
        variant="link"
        size="xs"
        onClick={() => openPanel('theme')}
        className="h-auto px-0 text-foreground underline"
      >
        {copy.logoNote}
      </Button>
    </div>
  )
}
