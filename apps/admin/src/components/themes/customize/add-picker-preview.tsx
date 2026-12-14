'use client'

import { SECTION_SOURCES } from '@commerce/blocks/puck'
import {
  presetPictureKey,
  presetsFor,
  sectionPresetsContent,
} from '@commerce/blocks/section-presets'
import { Plus, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import Image from 'next/image'
import { toast } from 'sonner'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { PickerItem } from '@/lib/customize-add-picker'
import { CHROME_FOCUS, CHROME_GROUP_LABEL, CHROME_META } from '@/lib/customize-chrome'
import { deleteMySection } from '@/lib/customize-my-sections'
import type { PickerMode } from '@/lib/use-add-picker'
import LiveSectionPreview from './live-section-preview'
import SectionPicture, { hasSectionPicture } from './section-picture'
import SectionPreview from './section-preview'

type AddPickerPreviewProps = {
  /** The row under the pointer or keyboard; the first item until there is one. */
  item: PickerItem | null
  mode: PickerMode
  disabled: boolean
  /** Adds the item, in one of its styles when `presetId` is given. */
  onAdd: (item: PickerItem, presetId?: string) => void
  className?: string
}

type StyleWords = Record<string, Record<string, { label: string; description: string }>>

/**
 * The Add popover's large preview (Figma 1231:163, right), filling the pane above its words: the
 * static picture from `bun run section-previews` when the section has one (shown at once, so
 * moving between rows is instant), else our own section drawn live with sample content in the
 * theme's colours and fonts (`LiveSectionPreview`), else an illustrated stand-in; its name, one
 * line on what it does, the styles it offers (their pictures the same way), and an Add button.
 */
export default function AddPickerPreview({
  item,
  mode,
  disabled,
  onAdd,
  className,
}: AddPickerPreviewProps) {
  // Hooks
  const copy = useCopy(customizeContent.addSection)
  const mineCopy = useCopy(customizeContent.mySections)
  const styleWords = useCopy(sectionPresetsContent)

  // Helpers
  /** A style's name and line in the member's language (the blocks package holds the English). */
  const wordsFor = (
    sectionType: string,
    presetId: string,
    fallback: { label: string; description: string },
  ) => (styleWords as unknown as StyleWords)[sectionType]?.[presetId] ?? fallback

  // Event handlers
  /** A saved section can be deleted from My sections here, as in Shopify's saved list. */
  const handleDelete = async (id: string) => {
    try {
      await deleteMySection(id)
      toast.success(mineCopy.removed)
    } catch {
      toast.error(mineCopy.removeFailed)
    }
  }

  // Early returns
  if (!item) {
    return (
      <div className={cn('items-center justify-center p-6 text-center', className)}>
        <p className="text-xs text-muted-foreground">{copy.preview.hint}</p>
      </div>
    )
  }

  // Render logic
  const type = item.add.kind === 'type' ? item.add.type : null
  // The first style is the plain defaults, which the Add button already adds.
  const styles = type ? presetsFor(type).slice(1) : []
  const saved = item.add.kind === 'saved' ? item.add.section : null
  const source = type ? SECTION_SOURCES[type] : undefined
  const by = item.source ?? source?.name
  let picture = (
    <SectionPreview
      type={item.type}
      handle={item.handle}
      className="aspect-video w-full rounded-lg"
    />
  )
  if (type && hasSectionPicture(type)) {
    // The static picture first: no frame to build, so hovering from row to row is instant.
    picture = (
      <SectionPicture
        type={type}
        label={item.label}
        fit="card"
        className="max-h-full w-full rounded-lg border border-border"
      />
    )
  } else if (type) {
    // No picture yet: drawn live with sample content, the sketch above as its fallback.
    picture = (
      <LiveSectionPreview
        key={type}
        type={type}
        fit="pane"
        fallback={picture}
        className="size-full rounded-lg"
      />
    )
  } else if (saved?.thumbnail) {
    picture = (
      <span className="relative block aspect-video w-full overflow-hidden rounded-lg border border-border">
        <Image
          src={saved.thumbnail}
          alt=""
          fill
          sizes="30rem"
          className="object-cover object-top"
        />
      </span>
    )
  }
  return (
    <div className={cn('min-h-0 flex-col gap-3 overflow-y-auto p-3', className)}>
      {/* The preview takes every bit of height the words below leave. */}
      <div className="flex min-h-40 flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted">
        {picture}
      </div>
      <div className="flex shrink-0 flex-col gap-1 px-1">
        <p className="text-sm leading-5 font-semibold text-foreground">{item.label}</p>
        {item.description ? (
          <p className="text-caption leading-5 text-muted-foreground">{item.description}</p>
        ) : null}
        {by ? <p className={CHROME_META}>{copy.by(by)}</p> : null}
      </div>
      {type && styles.length > 0 ? (
        <div className="flex shrink-0 flex-col gap-1.5 px-1">
          <p className={CHROME_GROUP_LABEL}>{copy.preview.styles}</p>
          <ul className="grid grid-cols-3 gap-2">
            {styles.map((preset) => {
              const key = presetPictureKey(type, preset.id)
              const { label, description } = wordsFor(type, preset.id, preset)
              const tile = hasSectionPicture(key) ? (
                <SectionPicture
                  type={key}
                  label={copy.preview.stylePicture(item.label, label)}
                  fit="tile"
                  className="size-full"
                />
              ) : (
                <LiveSectionPreview
                  key={key}
                  type={type}
                  presetId={preset.id}
                  fit="tile"
                  className="size-full"
                  fallback={
                    <SectionPreview type={type} className="size-full rounded-none border-0" />
                  }
                />
              )
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onAdd(item, preset.id)}
                    aria-label={copy.preview.style(label)}
                    title={description}
                    className={cn(
                      'group/style flex w-full flex-col gap-1 rounded-md text-left',
                      CHROME_FOCUS,
                    )}
                  >
                    <span className="flex aspect-[128/88] w-full overflow-hidden rounded-md border border-border bg-muted transition-colors group-hover/style:border-primary">
                      {tile}
                    </span>
                    <span className="truncate text-xs text-foreground">{label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
      <div className="flex shrink-0 items-center gap-2 px-1 pb-1">
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAdd(item)}>
          <Plus aria-hidden data-icon="inline-start" />
          {mode === 'block' ? copy.addBlock : copy.add}
        </Button>
        {saved ? (
          <Button size="sm" variant="ghost" onClick={() => handleDelete(saved.id)}>
            <Trash2 aria-hidden data-icon="inline-start" />
            {mineCopy.remove(saved.name)}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
