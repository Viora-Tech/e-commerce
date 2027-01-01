'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import NameDialog from '@/components/fields/name-dialog'
import { customizeToolsContent } from '@/data/customize-tools'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import type { ThemeItem } from '../theme-types'

type RenameThemeDialogProps = {
  open: boolean
  record: ThemeItem
  onClose: () => void
  /** The theme under its new name. */
  onRecord: (record: ThemeItem) => void
}

/** Rename theme in the editor, from the theme's name menu (frame 76) and the ⋯ menu. */
export default function RenameThemeDialog({
  open,
  record,
  onClose,
  onRecord,
}: RenameThemeDialogProps) {
  // Hooks
  const copy = useCopy(themesContent.renameDialog)
  const menu = useCopy(customizeToolsContent.menu)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleRename = async (name: string) => {
    setBusy(true)
    try {
      onRecord(await api.themes.rename({ id: record.id, name }))
      onClose()
      toast.success(menu.renamed)
    } catch {
      toast.error(menu.renameFailed)
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <NameDialog
      open={open}
      key={record.name}
      title={copy.title}
      label={copy.name}
      submitLabel={copy.confirm}
      cancelLabel={copy.cancel}
      initialName={record.name}
      maxLength={50}
      isValid={(name) => name !== record.name}
      busy={busy}
      onCancel={onClose}
      onSubmit={handleRename}
    />
  )
}
