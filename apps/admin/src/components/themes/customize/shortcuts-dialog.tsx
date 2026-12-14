'use client'

import KeyboardShortcutsDialog from '@/components/layout/keyboard-shortcuts-dialog'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import ShortcutList from './shortcut-list'

type ShortcutsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The editor's keyboard shortcuts (Figma "Editor sidebars · Shopify copy", frame 19), in the one
 * shortcuts dialog (`layout/keyboard-shortcuts-dialog`): a plain dialog, three groups, keys on
 * the right in small grey key caps. It opens from the ⋯ menu, the Help panel or with `?`.
 */
export default function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.help)

  return (
    <KeyboardShortcutsDialog open={open} onOpenChange={onOpenChange} title={copy.dialogTitle}>
      <ShortcutList />
    </KeyboardShortcutsDialog>
  )
}
