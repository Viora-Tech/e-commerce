'use client'

import ConfirmDialog from '@/components/layout/confirm-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { displayThemeName } from '@/lib/customize-theme-name'

type PublishThemeDialogProps = {
  open: boolean
  /** The theme being published. */
  name: string
  /** The theme live now, if the store has one. */
  liveName: string | null
  /** Unsaved changes: they are saved first, and the dialog says so. */
  dirty: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => Promise<void>
}

/**
 * Publish confirmation, Shopify's (Figma "Editor sidebars · Shopify copy", frame 20): a short
 * dialog, "Publish Blocks?", one line naming the theme that stops being live and that it can be
 * published again, then Cancel and a dark Publish. With unsaved changes the line adds that they
 * are saved first.
 */
export default function PublishThemeDialog({
  open,
  name,
  liveName,
  dirty,
  onOpenChange,
  onConfirm,
}: PublishThemeDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.publishDialog)

  // Render logic
  const shown = displayThemeName(name)
  const live = liveName ? displayThemeName(liveName) : null
  const line = live ? copy.body(shown, live) : copy.bodyNoLive(shown)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title(shown)}
      body={dirty ? `${line} ${copy.saveFirst}` : line}
      confirmLabel={copy.publish}
      cancelLabel={copy.cancel}
      tone="default"
      onConfirm={onConfirm}
    />
  )
}
