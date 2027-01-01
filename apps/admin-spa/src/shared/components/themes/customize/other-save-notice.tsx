'use client'

import { InfoIcon, RefreshCw } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { OtherSave } from '@/lib/use-other-save'

type OtherSaveNoticeProps = {
  other: OtherSave | null
  /** The signed-in member, as saves name them. */
  me: string
  /** How many unsaved changes this editor holds. */
  changes: number
  /** Save was pressed while this notice stands: ask at once. */
  asking: boolean
  onAsking: (asking: boolean) => void
  /** Saves this editor's copy over the other. */
  onKeepMine: () => Promise<unknown>
  /** Drops this editor's changes and loads the theme as it was saved. */
  onReload: () => Promise<void>
}

/**
 * The yellow line under the top bar when the theme was saved somewhere else meanwhile (Figma
 * "Editor sidebars · Shopify copy", frame 61). Keep mine saves over it after one more question;
 * Reload takes the saved theme and says how many changes it throws away.
 */
export default function OtherSaveNotice({
  other,
  me,
  changes,
  asking,
  onAsking,
  onKeepMine,
  onReload,
}: OtherSaveNoticeProps) {
  // Hooks
  const copy = useCopy(customizeContent.otherSave)
  const [leaving, setLeaving] = useState(false)

  // Early returns
  if (!other) return null

  // Render logic
  const minutes = Math.max(0, Math.floor((Date.now() - other.at.getTime()) / 60_000))
  const when = copy.when(minutes)
  const saved =
    !other.by || other.by === me ? copy.savedTab(other.by, when) : copy.savedBy(other.by, when)

  return (
    <>
      <div
        role="status"
        className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-warning-border bg-warning-soft px-4 py-1.5 text-caption text-foreground"
      >
        <InfoIcon aria-hidden className="size-4 shrink-0 text-warning" />
        <p className="min-w-0 flex-1">
          {saved} {changes > 0 ? copy.unsaved(changes) : null}
        </p>
        <span className="flex shrink-0 items-center gap-1.5">
          {changes > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onAsking(true)}>
              {copy.keepMine}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => (changes > 0 ? setLeaving(true) : void onReload())}
          >
            <RefreshCw aria-hidden />
            {copy.reload}
          </Button>
        </span>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={onAsking}
        title={copy.keepTitle}
        body={copy.keepBody(saved)}
        confirmLabel={copy.keepConfirm}
        tone="default"
        onConfirm={async () => {
          await onKeepMine()
        }}
      />
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={copy.reloadTitle(changes)}
        body={copy.reloadBody}
        confirmLabel={copy.reloadConfirm}
        tone="destructive"
        onConfirm={onReload}
      />
    </>
  )
}
