'use client'

import { ChevronDown, Eye, Globe, Save, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { ButtonGroup } from '@commerce/ui/shadcn/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type SaveSplitButtonProps = {
  live: boolean
  dirty: boolean
  saving: boolean
  /** No connection: Save and its menu wait, and say why (frame 91). */
  offline: boolean
  publishing: boolean
  /** The member may publish: the ▾ menu offers Publish on a draft theme. */
  canPublish: boolean
  /** Imported themes: files saved in Edit code, published with the next Save. */
  codeDrafts: number
  /** The storefront preview of this page, opened by "Save and preview". */
  previewHref: string
  /** Saves; resolves true when it worked. */
  onSave: () => Promise<boolean>
  onPublish: () => void
  onDiscard: () => void | Promise<void>
}

const ICON = 'size-4 text-muted-foreground'

/**
 * Shopify's "Save | ▾" (Figma "Editor sidebars · Shopify copy", frame 13): one dark button; the ▾
 * menu (15rem, right-aligned) holds Publish with "Make this theme live" (draft themes, members who
 * may publish), Save and preview, then, with unsaved changes only, Save with its keys and Discard
 * changes in red, which asks first. Save waits for a change; on the live theme saving is going live.
 */
export default function SaveSplitButton({
  live,
  dirty,
  saving,
  offline,
  publishing,
  canPublish,
  codeDrafts,
  previewHref,
  onSave,
  onPublish,
  onDiscard,
}: SaveSplitButtonProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const connection = useCopy(customizeContent.connection)
  const [discarding, setDiscarding] = useState(false)

  // Event handlers
  // The tab opens on the click (a tab opened after the save would be blocked), then shows the
  // preview once the save is done.
  const handleSaveAndPreview = async () => {
    const tab = window.open('about:blank', '_blank')
    const ok = dirty ? await onSave() : true
    if (!tab) return
    if (!ok) {
      tab.close()
      return
    }
    tab.opener = null
    tab.location.href = previewHref
  }

  // Render logic
  const busy = saving || publishing
  const title = codeDrafts ? copy.codeDrafts(codeDrafts) : live ? copy.saveLiveHint : undefined

  return (
    <>
      {/* A disabled button takes no pointer, so the group carries the offline tooltip. */}
      <ButtonGroup data-tip="save" title={offline ? connection.saveWaits : undefined}>
        <Button
          loading={busy}
          onClick={() => void onSave()}
          disabled={!dirty || busy || offline}
          title={title}
        >
          {copy.save}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon"
                className="border-l border-primary-foreground/20"
                aria-label={copy.saveMenu}
                title={copy.saveMenu}
              />
            }
            disabled={busy || offline}
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {!live && canPublish ? (
              <DropdownMenuItem onClick={onPublish} className="items-start">
                <Globe aria-hidden className={`${ICON} mt-0.5`} />
                <span className="flex flex-col">
                  {copy.publish}
                  <span className="text-xs text-muted-foreground">{copy.publishHint}</span>
                </span>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={() => void handleSaveAndPreview()}>
              <Eye aria-hidden className={ICON} />
              {copy.saveAndPreview}
            </DropdownMenuItem>
            {dirty ? (
              <>
                <DropdownMenuItem onClick={() => void onSave()}>
                  <Save aria-hidden className={ICON} />
                  {copy.save}
                  <DropdownMenuShortcut>{copy.saveKeys}</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDiscarding(true)}>
                  <Trash2 aria-hidden />
                  {copy.discardChanges}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title={copy.discardTitle}
        body={copy.discardBody}
        confirmLabel={copy.discardConfirm}
        tone="destructive"
        onConfirm={onDiscard}
      />
    </>
  )
}
