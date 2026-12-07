'use client'

import { X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import StatusChip from '@/components/layout/status-chip'
import { customizeToolsContent } from '@/data/customize-tools'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { useCustomizePuck } from '@/lib/customize-puck'
import { displayThemeName } from '@/lib/customize-theme-name'
import { useEditorTools, type VersionBatch, versionSummary } from '@/lib/customize-tools'
import { formatWhen } from '@/lib/format-date'
import { initials } from '@/lib/initials'
import { useVersionRestore } from '@/lib/use-version-restore'
import PanelTitle from './panel-title'

type VersionHistoryPanelProps = {
  theme: { id: string; name: string; live: boolean }
  /** The member editing: the "Now" row is theirs. */
  me: string
  /** Unsaved changes in the editor: only then is "Now · Current draft" listed. */
  dirty: boolean
  /** A version became the drafts (or Undo put them back): the editor loads the page again. */
  onRestored: () => void
}

const AVATAR =
  'flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-micro font-semibold text-foreground ring-1 ring-border'

/**
 * Version history as a side panel beside the canvas (Figma 1234:479; owner: a panel, not a
 * dialog). "Now" (the draft being edited, only while it has unsaved changes) first, then every save and publish, newest first, with
 * when, who and a short line on what it changed. A picked row offers Preview (the version on the
 * canvas, read only, with a bar to go back or restore) and Restore (its pages become the draft;
 * the toast can undo it).
 */
export default function VersionHistoryPanel({
  theme,
  me,
  dirty,
  onRestored,
}: VersionHistoryPanelProps) {
  // Hooks
  const copy = useCopy(customizeToolsContent.versions)
  const tools = useEditorTools()
  const components = useCustomizePuck((s) => s.config.components)
  const [batches, setBatches] = useState<VersionBatch[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const { restore, restoring } = useVersionRestore(theme.id, onRestored)
  useEffect(() => {
    let current = true
    api.themes.versions.list({ themeId: theme.id }).then(
      (next) => current && setBatches(next),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [theme.id])

  // Helpers
  const nameOf = (type: string) => components[type]?.label ?? type
  const tagOf = (b: VersionBatch, i: number) =>
    theme.live && i === 0
      ? { tone: 'success' as const, label: copy.live }
      : { tone: 'neutral' as const, label: b.reason === 'publish' ? copy.published : copy.saved }

  // Event handlers
  const handleClose = () => {
    tools.setPreviewing(null)
    tools.setVersionsOpen(false)
  }
  const handleRestore = async (batchId: string) => {
    if (await restore(batchId)) tools.setPreviewing(null)
  }

  // Render logic
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelTitle
        title={copy.title}
        action={
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleClose}
            aria-label={copy.close}
            title={copy.close}
          >
            <X aria-hidden />
          </Button>
        }
      />
      <p className="-mt-2 px-4 pb-3 text-xs leading-[1.0625rem] text-muted-foreground">
        {copy.body(displayThemeName(theme.name))}
      </p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-4">
        {dirty ? (
          <li className="flex items-center gap-3 rounded-lg px-2 py-2">
            <span className={AVATAR}>{initials(me)}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-caption font-medium text-foreground">{copy.now}</span>
              <span className="truncate text-xs text-muted-foreground">{me}</span>
            </span>
            <StatusChip tone="attention">{copy.current}</StatusChip>
          </li>
        ) : null}
        {failed ? (
          <li className="px-2 py-2 text-xs text-destructive">{copy.failed}</li>
        ) : batches === null ? (
          <li className="flex flex-col gap-2 px-2 py-2" aria-label={copy.loading}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </li>
        ) : batches.length === 0 ? (
          <li className="px-2 py-2 text-xs text-muted-foreground">{copy.empty}</li>
        ) : (
          batches.map((b, i) => {
            const selected = picked === b.batchId
            const tag = tagOf(b, i)
            return (
              <li
                key={b.batchId}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border border-transparent',
                  selected && 'border-border bg-muted/60 p-2',
                )}
              >
                <button
                  type="button"
                  onClick={() => setPicked(selected ? null : b.batchId)}
                  aria-expanded={selected}
                  className={cn(
                    'flex items-start gap-3 rounded-lg text-left',
                    !selected && 'px-2 py-2 hover:bg-muted/60',
                    CHROME_FOCUS,
                  )}
                >
                  <span className={AVATAR}>{initials(b.createdBy)}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-caption font-medium text-foreground">
                      {formatWhen(b.createdAt)}
                    </span>
                    {b.createdBy ? (
                      <span className="truncate text-xs text-muted-foreground">{b.createdBy}</span>
                    ) : null}
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {versionSummary(b.changes, nameOf, copy.summary)}
                    </span>
                  </span>
                  <StatusChip tone={tag.tone}>{tag.label}</StatusChip>
                </button>
                {selected ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => tools.setPreviewing(b)}
                      aria-pressed={tools.previewing?.batchId === b.batchId}
                    >
                      {copy.preview}
                    </Button>
                    <Button
                      size="sm"
                      loading={restoring}
                      onClick={() => void handleRestore(b.batchId)}
                    >
                      {copy.restore}
                    </Button>
                  </div>
                ) : null}
              </li>
            )
          })
        )}
      </ul>
    </div>
  )
}
