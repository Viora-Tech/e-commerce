'use client'

import { type FocalPoint, Picture } from '@commerce/blocks/media'
import { ImagePlus, MoreHorizontal, Pencil, TargetIcon, Trash2, Upload } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Input } from '@commerce/ui/shadcn/input'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { CSSProperties } from 'react'
import { type DragEvent, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import MediaPickDialog, { type PickedMedia } from '@/components/media/media-pick-dialog'
import type { MediaVariants } from '@/components/media/media-pick-types'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { rejectReason, uploadFile } from '@/lib/upload'
import FocalPointDialog from './focal-point-dialog'
import ImageFileLine from './image-file-line'

/**
 * A section image as stored in the theme doc: `{ url, alt, focal? }`
 * (`focal` documented in packages/blocks/src/focal-point.ts). Any other keys
 * already on the value are kept as they are.
 */
type ImageValue = { url?: string; alt?: string; focal?: FocalPoint } & Record<string, unknown>

type ImageFieldProps = {
  value: unknown
  onChange: (value: unknown) => void
  /**
   * A small tile with Change and Remove beside it (a section's background, frame 48). No focal
   * point: a background picture is always centred on the page.
   */
  tile?: boolean | undefined
  /** A video's cover: nothing reads its alt text out, so it has no box for it. */
  hideAlt?: boolean | undefined
}

type Preview = { variants: MediaVariants | null; thumbhash: string | null }

const NO_PREVIEW: Preview = { variants: null, thumbhash: null }

const asImage = (value: unknown) => (value ?? {}) as ImageValue

/**
 * The value with a new picture. The old focal point and alt text belonged to the old picture, so
 * the new one brings its own alt (empty when it has none).
 */
function withPicture(image: ImageValue, url: string, alt: string | null): ImageValue {
  const { focal: _drop, ...rest } = image
  return { ...rest, url, alt: alt ?? '' }
}

/**
 * Shopify's image setting (Figma "Editor sidebars · Shopify copy", frame 55). Empty: a dashed box
 * with Select (the media library) that also takes a dropped file. Filled: the picture, its file
 * name and size, Change, a ⋯ menu (Focal point, Alt text, Remove) and the alt text under it.
 */
export default function ImageField({
  value,
  onChange,
  tile = false,
  hideAlt = false,
}: ImageFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.image)
  const reducedMotion = useReducedMotion()
  const [picking, setPicking] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [preview, setPreview] = useState<Preview>(NO_PREVIEW)
  const [focusing, setFocusing] = useState(false)
  const altId = useId()
  /** The ⋯ menu's Alt text was chosen: the menu hands focus to the alt box as it closes. */
  const toAlt = useRef(false)
  const altInput = useRef<HTMLInputElement>(null)
  /** The value as last rendered or set: an upload that finishes later builds on it, not on a stale copy. */
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])

  // Helpers
  // A cover picked from now on also covers a YouTube or Vimeo player; one saved before never did,
  // and stays off the store until it is picked again.
  const cover = (next: ImageValue): ImageValue => (hideAlt ? { ...next, cover: true } : next)
  const set = (next: ImageValue) => {
    latest.current = next
    onChange(next)
  }

  // Event handlers
  const handlePick = (media: PickedMedia | null) => {
    setPicking(false)
    if (!media) return
    setPreview({ variants: media.variants ?? null, thumbhash: media.thumbhash ?? null })
    set(cover(withPicture(asImage(value), media.url, media.alt)))
  }

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))
    if (!file || progress !== null) return
    const reason = rejectReason(file)
    if (reason) {
      toast.error(reason)
      return
    }
    setProgress(0)
    const altBefore = asImage(value).alt ?? ''
    try {
      const done = await uploadFile(file, setProgress)
      setPreview(NO_PREVIEW)
      // Anything changed while the file uploaded is kept; alt typed meanwhile is for this picture.
      const now = asImage(latest.current)
      const typed = (now.alt ?? '') !== altBefore ? (now.alt ?? '') : null
      set(cover(withPicture(now, done.url, typed ?? done.alt)))
    } catch {
      toast.error(copy.uploadFailed)
    } finally {
      setProgress(null)
    }
  }

  const handleRemove = () => {
    const { focal: _drop, ...rest } = asImage(value)
    setPreview(NO_PREVIEW)
    set({ ...rest, url: '' })
  }

  const handleMenuClosed = () => {
    const alt = toAlt.current
    toAlt.current = false
    return alt ? altInput.current : true
  }

  /** The centre is what every picture does without a focal point, so it is not stored. */
  const handleFocal = (focal: FocalPoint | null) => {
    const { focal: _drop, ...rest } = asImage(value)
    setFocusing(false)
    set(focal ? { ...rest, focal } : rest)
  }

  // Render logic
  const image = asImage(value)
  const hasImage = Boolean(image.url)
  const uploading = progress !== null

  const small = tile && hasImage
  const pickButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={uploading}
      onClick={() => setPicking(true)}
      // The canvas opens this picker on a second click on the image (InspectorFields).
      data-image-pick=""
    >
      {hasImage ? copy.change : copy.select}
    </Button>
  )

  return (
    <div className="flex flex-col gap-3">
      <div className={small ? 'flex items-center gap-2.5' : 'contents'}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target only; Select is the keyboard path. */}
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={cn(
            'relative flex flex-col items-center justify-center gap-2 overflow-hidden border bg-muted/60 transition-colors duration-150 motion-reduce:transition-none',
            small ? 'h-16 w-28 shrink-0 rounded-lg' : 'min-h-30 rounded-lg',
            dragOver ? 'border-foreground bg-muted' : 'border-border',
            !hasImage && 'border-dashed',
          )}
        >
          {small && image.url ? (
            <Picture
              image={{ url: image.url, alt: image.alt ?? '', ...preview }}
              alt={image.alt ?? ''}
              width={224}
              height={128}
              sizes="7rem"
              className="size-full object-cover"
            />
          ) : hasImage && image.url ? (
            <Picture
              image={{ url: image.url, alt: image.alt ?? '', ...preview }}
              alt={image.alt ?? ''}
              width={640}
              height={400}
              sizes="20rem"
              className="block h-auto max-h-48 w-auto max-w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-5 text-center">
              <ImagePlus aria-hidden className="size-5 text-muted-foreground" />
              {pickButton}
              <p className="text-xs text-muted-foreground">{copy.dropHint}</p>
            </div>
          )}
          <AnimatePresence>
            {uploading || dragOver ? (
              <motion.div
                key="state"
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.15 }}
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/85 backdrop-blur-sm"
              >
                <Upload aria-hidden className="size-4 text-foreground" />
                <span className="text-xs font-medium" aria-live="polite">
                  {uploading ? copy.uploading(Math.round((progress ?? 0) * 100)) : copy.drop}
                </span>
                {uploading ? (
                  <span className="h-1 w-2/3 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full w-(--w) bg-foreground transition-[width] duration-150"
                      style={{ '--w': `${Math.round((progress ?? 0) * 100)}%` } as CSSProperties}
                    />
                  </span>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
        {small ? (
          <div className="flex flex-col items-start gap-1">
            {pickButton}
            <button
              type="button"
              onClick={handleRemove}
              className="rounded-md px-1 text-caption font-medium text-danger hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {copy.remove}
            </button>
          </div>
        ) : hasImage && image.url ? (
          <div className="flex items-center gap-2">
            <ImageFileLine url={image.url} />
            {pickButton}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={copy.more}
                    title={copy.more}
                  >
                    <MoreHorizontal aria-hidden />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="min-w-44" finalFocus={handleMenuClosed}>
                <DropdownMenuItem onClick={() => setFocusing(true)}>
                  <TargetIcon aria-hidden />
                  {copy.focal}
                </DropdownMenuItem>
                {hideAlt ? null : (
                  <DropdownMenuItem onClick={() => (toAlt.current = true)}>
                    <Pencil aria-hidden />
                    {copy.alt}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={handleRemove}>
                  <Trash2 aria-hidden />
                  {copy.remove}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      {hideAlt || (!hasImage && !uploading) ? null : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={altId} className="text-xs font-medium text-foreground">
            {copy.alt}
          </label>
          <Input
            ref={altInput}
            id={altId}
            data-alt-input=""
            value={image.alt ?? ''}
            onChange={(e) => set({ ...image, alt: e.target.value })}
            placeholder={copy.altPlaceholder}
            aria-describedby={`${altId}-hint`}
            size="lg"
            className={FIELD_CONTROL}
          />
          <p id={`${altId}-hint`} className="text-xs text-muted-foreground">
            {copy.altHint}
          </p>
        </div>
      )}
      {focusing && image.url ? (
        <FocalPointDialog
          url={image.url}
          alt={image.alt ?? ''}
          focal={image.focal}
          onClose={() => setFocusing(false)}
          onSave={handleFocal}
        />
      ) : null}
      <MediaPickDialog
        open={picking}
        title={copy.dialog}
        onClose={() => setPicking(false)}
        onPick={handlePick}
      />
    </div>
  )
}
