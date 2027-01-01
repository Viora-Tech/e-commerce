'use client'

import type { MediaReference } from '@commerce/core'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  Download,
  FileText,
  ImageIcon,
  Pencil,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import FallbackImage from '@/components/layout/fallback-image'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import { TILE } from '@/components/status/tile-tone'
import { filesPageContent } from '@/data/files-page'
import { mediaContent } from '@/data/media'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDateTime } from '@/lib/format-date'
import { isEditableImage } from '@/lib/image-edit'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { makeVideoPoster } from '@/lib/upload'
import { contentTypeOf, displayName, fileKind, formatBytes } from './file-meta'
import ImageEditorDialog from './image-editor-dialog'
import MediaFileAlt from './media-file-alt'
import MediaFileLink from './media-file-link'
import MediaFileName from './media-file-name'
import MediaFileUsedIn from './media-file-used-in'

type MediaFileData = Awaited<ReturnType<typeof api.media.get>>

type MediaFilePageProps = {
  file: MediaFileData
  usedIn: MediaReference[]
  /** The files either side in the library's order under its filter; null at either end. */
  neighbours: { previous: string | null; next: string | null }
  /** The library's search and type, carried to the previous / next links. */
  filter: { query: string | null; type: string | null }
}

/**
 * Content → Files → one file, in Shopify's layout: the file large on a dotted canvas with its
 * links below; on the right the Information card (name, alt text, details, used in) and a tool
 * card per edit the file supports (crop and adjust, poster from video).
 */
export default function MediaFilePage({ file, usedIn, neighbours, filter }: MediaFilePageProps) {
  // Hooks
  const mediaCopy = useCopy(mediaContent)
  const { details: copy, library, toasts } = useCopy(mediaContent)
  const { detail: page } = useCopy(filesPageContent)
  const router = useRouter()
  const [alt, setAlt] = useState(file.alt)
  const [savedName, setSavedName] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // Event handlers
  const handleDelete = async () => {
    try {
      await api.media.delete({ id: file.id })
    } catch (err) {
      toast.error(errorText(err, mediaCopy.errors.generic))
      throw err
    }
    toast.success(toasts.deleted)
    router.push(routes.content.files())
  }
  const handleMakePoster = async () => {
    const id = toast.loading(copy.makePoster)
    const done = await makeVideoPoster({ id: file.id, url: file.url })
    if (done) toast.success(toasts.posterMade, { id })
    else toast.error(toasts.posterFailed, { id })
  }

  // Render logic
  const name = savedName ?? (displayName(file) || copy.title)
  const type = contentTypeOf(file.contentType, file.key ?? file.url)
  const kind = type?.startsWith('image/')
    ? 'image'
    : type?.startsWith('video/')
      ? 'video'
      : 'document'
  const typeLabel = fileKind(type) || type || ''
  const size = file.size ? formatBytes(file.size) : ''
  const dimensions = file.width && file.height ? `${file.width} × ${file.height} px` : ''
  const status = file.missing
    ? copy.missing
    : file.status === 'ready'
      ? ''
      : (copy.statuses[file.status] ?? file.status)
  /* Shopify's tool cards under Information; ours are the edits this file supports. */
  const tools = [
    ...(isEditableImage(type)
      ? [{ label: page.editImage, icon: Pencil, onSelect: () => setEditing(true) }]
      : []),
    ...(kind === 'video'
      ? [{ label: page.makePoster, icon: ImageIcon, onSelect: () => void handleMakePoster() }]
      : []),
  ]
  const previousHref = neighbours.previous ? routes.content.file(neighbours.previous, filter) : null
  const nextHref = neighbours.next ? routes.content.file(neighbours.next, filter) : null

  return (
    <ProoflyDetailPage
      header={
        <PageHeader
          title={name}
          subtitle={[typeLabel, size, dimensions].filter(Boolean).join(' · ')}
          back={{ label: page.back, href: routes.content.files() }}
          lead={{ kind: 'icon', node: kind === 'image' ? <ImageIcon /> : <FileText /> }}
          actions={
            <>
              <StepLink href={previousHref} label={copy.previous}>
                <ChevronLeftIcon aria-hidden="true" />
              </StepLink>
              <StepLink href={nextHref} label={copy.next}>
                <ChevronRightIcon aria-hidden="true" />
              </StepLink>
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <a href={file.url} download={name} target="_blank" rel="noopener noreferrer" />
                }
              >
                <Download aria-hidden="true" />
                {copy.download}
              </Button>
              <ActionMenu
                label={copy.more}
                variant="outline"
                items={[
                  { label: copy.delete, onSelect: () => setDeleting(true), destructive: true },
                ]}
              />
            </>
          }
        />
      }
      main={
        <>
          {/* Shopify's file view: the file large on a dotted canvas. */}
          <section
            aria-label={page.previewArea}
            className="flex min-h-[28rem] items-center justify-center overflow-hidden rounded-lg border bg-muted bg-[radial-gradient(var(--color-border)_0.0625rem,transparent_0.0625rem)] bg-[length:1rem_1rem] p-6 md:min-h-[36rem]"
          >
            {kind === 'video' ? (
              // biome-ignore lint/a11y/useMediaCaption: merchant's own upload, previewed in admin.
              <video
                src={file.url}
                controls
                playsInline
                className="max-h-[32rem] max-w-full rounded-md shadow-card"
              />
            ) : kind === 'image' ? (
              <FallbackImage
                src={file.url}
                alt={alt ?? ''}
                className="max-h-[32rem] max-w-full rounded-md object-contain shadow-card"
                fallback={<FileText className="size-12 text-muted-foreground" aria-hidden />}
              />
            ) : (
              <IconBadge icon={FileText} tone={TILE.media} />
            )}
          </section>
          {file.missing ? <p className="text-body text-destructive">{copy.missingHint}</p> : null}
          <DataCard title={page.links}>
            <MediaFileLink url={file.url} variants={file.variants} />
          </DataCard>
        </>
      }
      side={
        <>
          <DataCard title={page.information}>
            <div className="flex flex-col gap-4">
              <MediaFileName key={file.id} id={file.id} name={name} onSaved={setSavedName} />
              <div className="flex flex-col gap-1.5">
                <span className="text-body font-medium text-ink-strong">{copy.alt}</span>
                <MediaFileAlt
                  key={file.id}
                  id={file.id}
                  alt={alt}
                  onSaved={(_, next) => setAlt(next)}
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-body font-medium text-ink-strong">{page.details}</span>
                <span className="text-caption text-muted-foreground tabular-nums">
                  {[typeLabel, dimensions, size].filter(Boolean).join(' · ')}
                </span>
                <span className="text-caption text-muted-foreground">
                  {page.added(formatDateTime(file.createdAt))}
                </span>
                {status ? (
                  <span className="text-caption text-muted-foreground">{status}</span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-body font-medium text-ink-strong">
                  {page.usedIn}
                  <span className="ml-1.5 text-caption text-muted-foreground tabular-nums">
                    {usedIn.length}
                  </span>
                </span>
                <MediaFileUsedIn rows={usedIn} />
              </div>
            </div>
          </DataCard>
          {tools.length > 0 ? (
            <ul className="flex flex-col gap-2" aria-label={page.tools}>
              {tools.map((tool) => (
                <li key={tool.label}>
                  <button
                    type="button"
                    onClick={tool.onSelect}
                    className="flex w-full items-center gap-3 rounded-lg border surface-card px-4 py-3 text-left text-body font-medium text-ink-strong transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <IconBadge icon={tool.icon} tone={TILE.media} size="sm" />
                    {tool.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      }
    >
      <ImageEditorDialog
        item={editing ? { id: file.id, url: file.url, alt, contentType: type } : null}
        mode="copy"
        onClose={() => setEditing(false)}
        onSaved={(_, edited) => router.push(routes.content.file(edited.id, filter))}
      />
      <ConfirmDialog
        tone="destructive"
        open={deleting}
        onOpenChange={setDeleting}
        title={library.deleteTitle}
        body={library.deleteBody(usedIn.length)}
        confirmLabel={library.deleteConfirm}
        cancelLabel={library.cancel}
        onConfirm={handleDelete}
      />
    </ProoflyDetailPage>
  )
}

/** A previous / next arrow: a link while there is a file that way, dimmed at either end. */
function StepLink({
  href,
  label,
  children,
}: {
  href: string | null
  label: string
  children: ReactNode
}) {
  return (
    <Button
      variant="outline"
      size="icon"
      disabled={!href}
      nativeButton={!href}
      render={href ? <Link href={href} /> : undefined}
      aria-label={label}
      title={label}
    >
      {children}
    </Button>
  )
}
