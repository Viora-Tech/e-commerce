'use client'

import { ChevronDown, Folder, Images } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import RowMenu from '@/components/table/row-menu'
import { filesPageContent } from '@/data/files-page'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import MediaFolderDialog from './media-folder-dialog'
import type { MediaFolder } from './use-media-folders'

type MediaFolderTreeProps = {
  folders: MediaFolder[]
  /** The folder being browsed; null is every file. */
  active: string | null
  /** Files in the store, beside the root row. */
  total: number
  onSelect: (folderId: string | null) => void
  /** A folder was renamed or deleted: read the list again. */
  onChanged: () => void
}

const ROW =
  'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-body transition-[background-color,color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * Shopify's Files sidebar: "Files" at the top with every folder folded under it. A folder's ⋯
 * renames or deletes it (only an empty folder can go). New folder sits in the page header.
 */
export default function MediaFolderTree({
  folders,
  active,
  total,
  onSelect,
  onChanged,
}: MediaFolderTreeProps) {
  // Hooks
  const { folders: copy } = useCopy(mediaContent)
  const { tree } = useCopy(filesPageContent)
  const [open, setOpen] = useState(true)
  const [renaming, setRenaming] = useState<MediaFolder | null>(null)
  const [deleting, setDeleting] = useState<MediaFolder | null>(null)

  // Event handlers
  const handleDelete = async () => {
    if (!deleting) return
    try {
      await api.media.deleteFolder({ id: deleting.id })
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
    toast.success(copy.deleted)
    if (active === deleting.id) onSelect(null)
    onChanged()
  }

  // Render logic
  const rowClass = (on: boolean) =>
    cn(
      ROW,
      on
        ? 'bg-muted font-medium text-ink-strong'
        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
    )

  return (
    <nav
      aria-label={tree.label}
      className="flex flex-col gap-0.5 rounded-lg border surface-card p-2 lg:sticky lg:top-4 lg:w-60 lg:shrink-0"
    >
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? tree.collapse : tree.expand}
          className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('size-4 transition-transform', open ? '' : '-rotate-90')}
          />
        </button>
        <button
          type="button"
          className={rowClass(active === null)}
          aria-current={active === null ? 'page' : undefined}
          onClick={() => onSelect(null)}
        >
          <Images aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{tree.root}</span>
          <span className="text-caption tabular-nums text-muted-foreground">{total}</span>
        </button>
      </div>
      {open
        ? folders.map((folder) => {
            const on = active === folder.id
            return (
              <div key={folder.id} className="group/folder flex items-center gap-0.5 pl-6">
                <button
                  type="button"
                  className={rowClass(on)}
                  aria-current={on ? 'page' : undefined}
                  onClick={() => onSelect(folder.id)}
                >
                  <Folder aria-hidden="true" className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                  <span className="text-caption tabular-nums text-muted-foreground">
                    {copy.count(folder.files)}
                  </span>
                </button>
                <span className="opacity-0 transition-opacity group-hover/folder:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <RowMenu
                    items={[
                      { label: copy.rename, onSelect: () => setRenaming(folder) },
                      {
                        label: copy.delete,
                        onSelect: () => setDeleting(folder),
                        destructive: true,
                      },
                    ]}
                  />
                </span>
              </div>
            )
          })
        : null}
      {renaming ? (
        <MediaFolderDialog
          key={renaming.id}
          folder={renaming}
          onClose={() => setRenaming(null)}
          onSaved={onChanged}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setDeleting(null)}
          title={copy.deleteTitle(deleting.name)}
          body={deleting.files > 0 ? copy.notEmpty(deleting.files) : copy.deleteBody}
          confirmLabel={copy.delete}
          cancelLabel={copy.cancel}
          tone="destructive"
          confirmDisabled={deleting.files > 0}
          onConfirm={handleDelete}
        />
      ) : null}
    </nav>
  )
}
