'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { MediaFolder } from './use-media-folders'

type MoveToFolderDialogProps = {
  /**
   * What is moved: the ids, a name for the dialog ("Red pad.jpg", "3 files") and the folder
   * they share (null for none or a mix), which starts ticked.
   */
  files: { ids: string[]; name: string; folderId: string | null }
  folders: MediaFolder[]
  onClose: () => void
  /** Moved: the files' new folder (null for none). */
  onMoved: (ids: string[], folderId: string | null) => void
}

const NONE = 'none'

/** "Move to folder" on one file or the ticked ones (#91): pick a folder or none. Keyed by the caller. */
export default function MoveToFolderDialog({
  files,
  folders,
  onClose,
  onMoved,
}: MoveToFolderDialogProps) {
  // Hooks
  const { folders: copy } = useCopy(mediaContent)
  const [target, setTarget] = useState(files.folderId ?? NONE)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const folderId = target === NONE ? null : target
    setBusy(true)
    try {
      await api.media.moveToFolder({ ids: files.ids, folderId })
      const name = folders.find((f) => f.id === folderId)?.name ?? copy.noFolder
      toast.success(copy.moved(name))
      onMoved(files.ids, folderId)
      onClose()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const unchanged = files.ids.length === 1 && target === (files.folderId ?? NONE)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent busy={busy}>
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{copy.moveTitle}</DialogTitle>
            <DialogDescription>{copy.moveBody(files.name)}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="media-move-folder">{copy.moveTarget}</FieldLabel>
            <Select value={target} onValueChange={(v) => v !== null && setTarget(v)}>
              <SelectTrigger id="media-move-folder">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{copy.noFolder}</SelectItem>
                {folders.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {copy.cancel}
            </Button>
            <Button loading={busy} type="submit" disabled={busy || unchanged}>
              {copy.move}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
