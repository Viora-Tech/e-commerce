'use client'

import { LinkIcon, RefreshCw } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { MouseEvent } from 'react'
import { toast } from 'sonner'
import { filesPageContent } from '@/data/files-page'
import { useCopy } from '@/hooks/use-copy'

type MediaRowIconsProps = {
  url: string
  /** Opens "Replace file"; absent for files that cannot be replaced from a link (videos). */
  onReplace?: (() => void) | undefined
}

const CELL =
  'flex size-11 items-center justify-center text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 group-hover/row:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none [@media(hover:none)]:opacity-100 [&_svg]:size-4'

/** Shopify's two row-end icons, shown on hover: Replace and Copy link. */
export default function MediaRowIcons({ url, onReplace }: MediaRowIconsProps) {
  // Hooks
  const { row: copy } = useCopy(filesPageContent)

  // Event handlers
  const handleCopy = async (e: MouseEvent) => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(url)
      toast.success(copy.copied)
    } catch {
      toast.error(copy.copyFailed)
    }
  }

  // Render logic
  return (
    <div className="flex items-stretch justify-end">
      <button
        type="button"
        className={cn(CELL, !onReplace && 'invisible')}
        aria-label={copy.replace}
        title={copy.replace}
        disabled={!onReplace}
        onClick={(e) => {
          e.stopPropagation()
          onReplace?.()
        }}
      >
        <RefreshCw aria-hidden="true" />
      </button>
      <button
        type="button"
        className={CELL}
        aria-label={copy.copyLink}
        title={copy.copyLink}
        onClick={handleCopy}
      >
        <LinkIcon aria-hidden="true" />
      </button>
    </div>
  )
}
