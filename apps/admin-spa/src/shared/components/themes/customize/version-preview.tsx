'use client'

import { History } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { customizeToolsContent } from '@/data/customize-tools'
import { useCopy } from '@/hooks/use-copy'
import { useEditorTools, type VersionBatch } from '@/lib/customize-tools'
import { formatWhen } from '@/lib/format-date'
import { useVersionRestore } from '@/lib/use-version-restore'
import { versionPreviewUrl } from '../theme-types'

type VersionPreviewProps = {
  batch: VersionBatch
  /** The theme's signed preview and the page the canvas is on. */
  preview: { themeId: string; origin: string; token: string; path: string }
  onRestored: () => void
}

/**
 * A saved version on the canvas, read only (Figma 1234:479): the store page as that version had
 * it (the storefront's version preview), over the canvas, with a bar at the bottom: "Previewing
 * the version from 3 Dec, 18:40 by Riya Mehra", Back to draft and Restore.
 */
export default function VersionPreview({ batch, preview, onRestored }: VersionPreviewProps) {
  // Hooks
  const copy = useCopy(customizeToolsContent.versions)
  const tools = useEditorTools()
  const { restore, restoring } = useVersionRestore(preview.themeId, onRestored)

  // Event handlers
  const handleRestore = async () => {
    if (await restore(batch.batchId)) tools.setPreviewing(null)
  }

  // Render logic
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-muted p-3 px-6">
      <iframe
        key={batch.batchId}
        title={copy.frameTitle}
        src={versionPreviewUrl(preview.origin, preview.token, batch.batchId, preview.path)}
        className="min-h-0 w-full flex-1 rounded-[0.625rem] border-0 bg-card shadow-popover"
      />
      <div
        role="status"
        className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-popover py-1.5 pr-1.5 pl-4 text-caption text-popover-foreground shadow-popover ring-1 ring-border"
      >
        <History aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="whitespace-nowrap">
          {copy.previewing(formatWhen(batch.createdAt), batch.createdBy)}
        </span>
        <Button variant="ghost" size="sm" onClick={() => tools.setPreviewing(null)}>
          {copy.backToDraft}
        </Button>
        <Button size="sm" loading={restoring} onClick={() => void handleRestore()}>
          {copy.restore}
        </Button>
      </div>
    </div>
  )
}
