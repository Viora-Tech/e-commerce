'use client'

import { siteConfig } from '@commerce/config/site'
import { Database, ImagePlus, Images, LayoutGrid, ListView, Plus, Upload } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Suspense, useRef, useState } from 'react'
import { toast } from 'sonner'
import FileDropzone from '@/components/fields/file-dropzone'
import ActionMenu from '@/components/layout/action-menu'
import EmptyState from '@/components/layout/empty-state'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import ViewSelect from '@/components/table/view-select'
import { filesPageContent } from '@/data/files-page'
import { imageEditorContent } from '@/data/image-editor'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { isEditableImage } from '@/lib/image-edit'
import { routes } from '@/lib/routes'
import { rejectReason } from '@/lib/upload'
import BackgroundWorkNotice from './background-work-notice'
import { displayName, FILE_TABS, formatBytes } from './file-meta'
import {
  ALT_FILTERS,
  CLEAR_FILES_FILTERS,
  filesFilterGroups,
  SIZE_FILTERS,
  sortFromApi,
  sortToApi,
  USED_FILTERS,
} from './media-file-filters'
import MediaFileTable from './media-file-table'
import MediaFolderDialog from './media-folder-dialog'
import MediaFolderTree from './media-folder-tree'
import MediaGridCard from './media-grid-card'
import MediaLibraryDialogs, { type LibraryDialog } from './media-library-dialogs'
import MediaPageDrop from './media-page-drop'
import type { MediaTileAction } from './media-tile'
import MediaUploadProgress from './media-upload-progress'
import { useMediaFolders } from './use-media-folders'
import {
  type FileCounts,
  type MediaListItem,
  type MediaListQuery,
  type MediaListResult,
  useMediaLibraryData,
} from './use-media-library-data'
import { useUploadQueue } from './use-upload-queue'

export type { FileCounts }

export type MediaLibraryInitial = {
  query: MediaListQuery
  result: MediaListResult
  counts: FileCounts
  /** Bytes the store's ready files take, for the summary line. */
  usedBytes: number
}

const LAYOUTS = ['list', 'grid'] as const

/** The URL state as the list reads it (everything but the layout). */
const listQueryOf = ({ view: _view, ...q }: MediaListQuery & { view: string }): MediaListQuery => q
const SORTS = ['newest', 'oldest', 'name', 'nameDesc', 'size', 'smallest'] as const

function MediaLibraryContent({ initial }: { initial: MediaLibraryInitial }) {
  // Hooks
  const mediaCopy = useCopy(mediaContent)
  const copy = useCopy(filesPageContent)
  const { title: editImageLabel } = useCopy(imageEditorContent)
  const fileInput = useRef<HTMLInputElement>(null)
  const [q, setQ] = useQueryStates(
    {
      query: parseAsString.withDefault(''),
      page: parseAsInteger.withDefault(1),
      perPage: parseAsInteger.withDefault(siteConfig.ui.rowsPerPage.default),
      type: parseAsStringLiteral(FILE_TABS),
      view: parseAsStringLiteral(LAYOUTS).withDefault('list'),
      folder: parseAsString,
      sort: parseAsStringLiteral(SORTS),
      size: parseAsStringLiteral(SIZE_FILTERS),
      used: parseAsStringLiteral(USED_FILTERS),
      alt: parseAsStringLiteral(ALT_FILTERS),
    },
    { shallow: true },
  )
  const data = useMediaLibraryData(listQueryOf(q), initial)
  const { folders, reload: reloadFolders } = useMediaFolders()
  const [dialog, setDialog] = useState<LibraryDialog | null>(null)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const queue = useUploadQueue(async (done) => {
    setQ({ page: 1 })
    /* Uploaded while a folder is open: it goes in that folder, so it stays in view. */
    if (q.folder) {
      await api.media.moveToFolder({ ids: [done.id], folderId: q.folder }).catch(() => undefined)
      reloadFolders()
    }
    data.reload()
  })

  // Helpers
  const actionsFor = (item: MediaListItem): MediaTileAction[] => [
    { label: mediaCopy.tile.editAlt, onSelect: () => setDialog({ kind: 'alt', item }) },
    {
      label: mediaCopy.tile.moveToFolder,
      onSelect: () =>
        setDialog({
          kind: 'move',
          ids: [item.id],
          name: displayName(item),
          folderId: item.folderId,
          clear: () => {},
        }),
    },
    ...(isEditableImage(item.contentType)
      ? [{ label: editImageLabel, onSelect: () => setDialog({ kind: 'edit', item }) }]
      : []),
    {
      label: mediaCopy.tile.delete,
      onSelect: () => setDialog({ kind: 'delete', item }),
      destructive: true,
    },
  ]
  /** The file's page carries the search and type, so its arrows step through this same list. */
  const fileHref = (item: MediaListItem) =>
    routes.content.file(item.id, { query: q.query, type: q.type })

  // Event handlers
  const handleFiles = (files: File[]) => void queue.start(files)
  const handlePicked = () => {
    handleFiles(Array.from(fileInput.current?.files ?? []))
    if (fileInput.current) fileInput.current.value = ''
  }
  const handleUrlUpload = async (url: string) => {
    let blob: Blob
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error()
      blob = await res.blob()
    } catch {
      throw new Error(copy.urlUpload.failed)
    }
    const name = url.split('/').pop()?.split('?')[0] || 'file'
    const file = new File([blob], name, { type: blob.type })
    const reason = rejectReason(file)
    if (reason) throw new Error(reason)
    handleFiles([file])
  }
  const handleAltSaved = (id: string, alt: string | null) =>
    data.setItems((list) => list.map((i) => (i.id === id ? { ...i, alt } : i)))
  /** Moved out of the folder on screen: they leave the page; otherwise they just change folder. */
  const handleMoved = (ids: string[], folderId: string | null) => {
    if (q.folder && folderId !== q.folder) {
      data.setItems((list) => list.filter((i) => !ids.includes(i.id)))
      data.setTotal((n) => Math.max(0, n - ids.length))
    } else {
      data.setItems((list) => list.map((i) => (ids.includes(i.id) ? { ...i, folderId } : i)))
    }
    reloadFolders()
  }
  const handleDeleted = (ids: string[]) => {
    data.setItems((list) => list.filter((i) => !ids.includes(i.id)))
    data.setTotal((n) => Math.max(0, n - ids.length))
    void data.reloadCounts()
    reloadFolders()
  }
  const handleDeleteOne = async (item: MediaListItem) => {
    try {
      await api.media.delete({ id: item.id })
    } catch (err) {
      toast.error(errorText(err, mediaCopy.errors.generic))
      throw err
    }
    handleDeleted([item.id])
    toast.success(mediaCopy.toasts.deleted)
  }
  const handleBulkMove = (ids: string[], clear: () => void) => {
    const picked = data.items.filter((i) => ids.includes(i.id))
    const shared = picked.every((i) => i.folderId === picked[0]?.folderId)
    setDialog({
      kind: 'move',
      ids,
      name: ids.length === 1 && picked[0] ? displayName(picked[0]) : copy.bulk.moveName(ids.length),
      folderId: shared ? (picked[0]?.folderId ?? null) : null,
      clear,
    })
  }
  const handleBulkDelete = (ids: string[], clear: () => void) => {
    const used = data.items.filter((i) => ids.includes(i.id) && i.usedBy > 0).length
    setDialog({ kind: 'bulkDelete', ids, used, clear })
  }

  // Render logic
  const filtered = Boolean(q.query || q.type || q.size || q.used || q.alt)
  const empty =
    data.items.length === 0 && queue.pending.length === 0 && !filtered && !q.folder && !data.failed
  const openFolder = q.folder ? folders.find((f) => f.id === q.folder) : undefined
  /* Inside a folder the store-wide counts would mislead: All counts the folder, types go blank. */
  const typeCounts = q.folder ? null : data.counts
  const emptyBody =
    q.folder && !filtered ? mediaCopy.library.emptyFolder : mediaCopy.library.noMatch
  const views = (
    <div className="flex items-center gap-1">
      <ViewSelect
        value={q.type}
        onChange={(next) => setQ({ type: next, page: 1 })}
        options={[
          {
            value: null,
            label: mediaCopy.library.tabs.all,
            count: q.folder ? openFolder?.files : data.counts.all,
          },
          { value: 'image', label: mediaCopy.library.tabs.image, count: typeCounts?.image },
          { value: 'video', label: mediaCopy.library.tabs.video, count: typeCounts?.video },
          {
            value: 'document',
            label: mediaCopy.library.tabs.document,
            count: typeCounts?.document,
          },
        ]}
      />
      <ToggleGroup
        variant="segmented"
        aria-label={copy.views.layout}
        value={[q.view]}
        onValueChange={(v) => {
          const next = LAYOUTS.find((x) => x === v[0])
          if (next) setQ({ view: next })
        }}
      >
        <ToggleGroupItem value="list" aria-label={copy.views.list} title={copy.views.list}>
          <ListView aria-hidden />
        </ToggleGroupItem>
        <ToggleGroupItem value="grid" aria-label={copy.views.grid} title={copy.views.grid}>
          <LayoutGrid aria-hidden />
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
  const common = {
    items: data.items,
    total: data.total,
    page: q.page,
    perPage: q.perPage,
    query: q.query,
    failed: data.failed,
    onRetry: data.retry,
    onQueryChange: (next: string) => setQ({ query: next, page: 1 }),
    onPageChange: (page: number) => setQ({ page }),
    onPerPageChange: (perPage: number) => setQ({ perPage, page: 1 }),
    views,
    emptyBody,
    href: fileHref,
    actions: actionsFor,
  }

  return (
    <ProoflyListPage
      title={mediaCopy.library.title}
      summary={mediaCopy.library.summary(data.counts.all, formatBytes(data.usedBytes))}
      actions={
        <>
          <ActionMenu
            label={copy.header.more}
            variant="outline"
            items={[
              {
                label: copy.header.uploadFromUrl,
                icon: Upload,
                onSelect: () => setDialog({ kind: 'url' }),
              },
              { label: copy.header.storage, icon: Database, href: routes.content.storage() },
            ]}
          />
          <Button type="button" variant="outline" onClick={() => setCreatingFolder(true)}>
            <Plus aria-hidden="true" />
            {copy.header.newFolder}
          </Button>
          <Button type="button" onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" />
            {copy.header.upload}
          </Button>
        </>
      }
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={mediaContent.accept}
        onChange={handlePicked}
        className="sr-only"
        tabIndex={-1}
        aria-label={copy.header.upload}
      />
      <BackgroundWorkNotice />
      <MediaPageDrop onFiles={handleFiles}>
        {empty ? (
          <EmptyState
            variant="page"
            icon={Images}
            heading={mediaCopy.library.empty.heading}
            body={mediaCopy.library.empty.body}
            action={
              <div className="w-full max-w-md">
                <FileDropzone
                  onFiles={handleFiles}
                  accept={mediaContent.accept}
                  copy={mediaCopy.dropzone}
                  icon={ImagePlus}
                  className="py-8"
                />
              </div>
            }
          />
        ) : (
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            <MediaFolderTree
              folders={folders}
              active={q.folder}
              total={data.counts.all}
              onSelect={(next) => setQ({ folder: next, page: 1 })}
              onChanged={reloadFolders}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              <MediaUploadProgress pending={queue.pending} />
              {q.view === 'grid' ? (
                <MediaGridCard {...common} />
              ) : (
                <MediaFileTable
                  {...common}
                  loading={data.loading}
                  filterGroups={filesFilterGroups(q, copy.filters, (patch) =>
                    setQ({ ...patch, page: 1 }),
                  )}
                  onClearAll={() => setQ({ ...CLEAR_FILES_FILTERS, query: '', page: 1 })}
                  sort={sortFromApi(q.sort)}
                  onSortChange={(next) => setQ({ sort: sortToApi(next), page: 1 })}
                  filtered={filtered}
                  onReplace={(item) => setDialog({ kind: 'replace', item })}
                  onAltSaved={handleAltSaved}
                  onBulkMove={handleBulkMove}
                  onBulkDelete={handleBulkDelete}
                />
              )}
            </div>
          </div>
        )}
      </MediaPageDrop>
      {creatingFolder ? (
        <MediaFolderDialog
          folder={null}
          onClose={() => setCreatingFolder(false)}
          onSaved={(saved) => {
            reloadFolders()
            setQ({ folder: saved.id, page: 1 })
          }}
        />
      ) : null}
      <MediaLibraryDialogs
        dialog={dialog}
        folders={folders}
        onClose={() => setDialog(null)}
        onAltSaved={handleAltSaved}
        onEdited={() => {
          setQ({ page: 1 })
          data.reload()
        }}
        onMoved={handleMoved}
        onDeleteOne={handleDeleteOne}
        onDeleted={handleDeleted}
        onReplaced={data.reload}
        onUrlUpload={handleUrlUpload}
      />
    </ProoflyListPage>
  )
}

/**
 * Content › Files in Shopify's layout (30 Nov 2026): header with ⋯ (Upload from URL, Storage),
 * New folder and Upload files; the folder tree beside the files table (or grid); drop files
 * anywhere on the page to upload them.
 */
export default function MediaLibrary({ initial }: { initial: MediaLibraryInitial }) {
  return (
    <Suspense>
      <MediaLibraryContent initial={initial} />
    </Suspense>
  )
}
