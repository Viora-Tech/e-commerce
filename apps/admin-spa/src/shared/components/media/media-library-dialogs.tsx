'use client'

import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { filesPageContent } from '@/data/files-page'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AltTextDialog from './alt-text-dialog'
import ImageEditorDialog from './image-editor-dialog'
import MediaLinkDialog from './media-link-dialog'
import MoveToFolderDialog from './move-to-folder-dialog'
import type { MediaFolder } from './use-media-folders'
import type { MediaListItem } from './use-media-library-data'

/** The one dialog the Files page has open, with what it acts on. */
export type LibraryDialog =
  | { kind: 'alt'; item: MediaListItem }
  | { kind: 'edit'; item: MediaListItem }
  | { kind: 'delete'; item: MediaListItem }
  | { kind: 'replace'; item: MediaListItem }
  | { kind: 'url' }
  | {
      kind: 'move'
      ids: string[]
      name: string
      folderId: string | null
      /** Clears the table's ticks once moved. */
      clear: () => void
    }
  | { kind: 'bulkDelete'; ids: string[]; used: number; clear: () => void }

type MediaLibraryDialogsProps = {
  dialog: LibraryDialog | null
  folders: MediaFolder[]
  onClose: () => void
  onAltSaved: (id: string, alt: string | null) => void
  /** An edited copy was saved as a new file. */
  onEdited: () => void
  onMoved: (ids: string[], folderId: string | null) => void
  onDeleteOne: (item: MediaListItem) => Promise<void>
  onDeleted: (ids: string[]) => void
  onReplaced: () => void
  onUrlUpload: (url: string) => Promise<void>
}

/** The Files page's dialogs: alt text, edit image, move, delete (one or many), replace and upload from URL. */
export default function MediaLibraryDialogs({
  dialog,
  folders,
  onClose,
  onAltSaved,
  onEdited,
  onMoved,
  onDeleteOne,
  onDeleted,
  onReplaced,
  onUrlUpload,
}: MediaLibraryDialogsProps) {
  // Hooks
  const mediaCopy = useCopy(mediaContent)
  const copy = useCopy(filesPageContent)

  // Event handlers
  const handleBulkDelete = async (ids: string[], clear: () => void) => {
    const gone: string[] = []
    for (const id of ids) {
      try {
        await api.media.delete({ id })
        gone.push(id)
      } catch {
        // Keep going; the toast below says how many went.
      }
    }
    onDeleted(gone)
    clear()
    if (gone.length === ids.length) toast.success(copy.bulk.deleted(gone.length))
    else toast.error(copy.bulk.partlyDeleted(gone.length, ids.length))
  }
  const handleReplace = async (item: MediaListItem, url: string) => {
    try {
      await api.media.replaceFromUrl({ id: item.id, url })
    } catch (err) {
      throw new Error(errorText(err, copy.replace.failed))
    }
    toast.success(copy.replace.done)
    onReplaced()
  }

  // Render logic
  const item = dialog && 'item' in dialog ? dialog.item : null

  return (
    <>
      <AltTextDialog
        key={`alt-${dialog?.kind === 'alt' ? item?.id : 'none'}`}
        item={dialog?.kind === 'alt' ? item : null}
        onClose={onClose}
        onSaved={onAltSaved}
      />
      <ImageEditorDialog
        key={`edit-${dialog?.kind === 'edit' ? item?.id : 'none'}`}
        item={dialog?.kind === 'edit' ? item : null}
        mode="copy"
        onClose={onClose}
        onSaved={onEdited}
      />
      {dialog?.kind === 'move' ? (
        <MoveToFolderDialog
          key={dialog.ids.join(',')}
          files={{ ids: dialog.ids, name: dialog.name, folderId: dialog.folderId }}
          folders={folders}
          onClose={onClose}
          onMoved={(ids, folderId) => {
            onMoved(ids, folderId)
            dialog.clear()
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          tone="destructive"
          open
          onOpenChange={(open) => !open && onClose()}
          title={mediaCopy.library.deleteTitle}
          body={mediaCopy.library.deleteBody(dialog.item.usedBy)}
          confirmLabel={mediaCopy.library.deleteConfirm}
          cancelLabel={mediaCopy.library.cancel}
          onConfirm={() => onDeleteOne(dialog.item)}
        />
      ) : null}
      {dialog?.kind === 'bulkDelete' ? (
        <ConfirmDialog
          tone="destructive"
          open
          onOpenChange={(open) => !open && onClose()}
          title={copy.bulk.deleteTitle(dialog.ids.length)}
          body={copy.bulk.deleteBody(dialog.used)}
          confirmLabel={copy.bulk.delete}
          cancelLabel={copy.bulk.cancel}
          onConfirm={() => handleBulkDelete(dialog.ids, dialog.clear)}
        />
      ) : null}
      {dialog?.kind === 'replace' ? (
        <MediaLinkDialog
          copy={copy.replace}
          onClose={onClose}
          onSubmit={(url) => handleReplace(dialog.item, url)}
        />
      ) : null}
      {dialog?.kind === 'url' ? (
        <MediaLinkDialog copy={copy.urlUpload} onClose={onClose} onSubmit={onUrlUpload} />
      ) : null}
    </>
  )
}
