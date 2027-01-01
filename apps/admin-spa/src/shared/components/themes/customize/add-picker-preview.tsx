'use client'

import { SECTION_SOURCES } from '@commerce/blocks/puck'
import {
  presetPictureKey,
  presetsFor,
  sectionPresetsContent,
} from '@commerce/blocks/section-presets'
import { cn } from '@commerce/ui/lib/utils'
import Image from '@/components/layout/app-image'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { PickerItem } from '@/lib/customize-add-picker'
import { CHROME_FOCUS, CHROME_GROUP_LABEL, CHROME_META } from '@/lib/customize-chrome'
import LiveSectionPreview from './live-section-preview'
import SectionPicture, { hasSectionPicture } from './section-picture'
import SectionPreview from './section-preview'

type AddPickerPreviewProps = {
  /** The row under the pointer or keyboard. */
  item: PickerItem
  disabled: boolean
  /** Adds the item in the style `presetId`. */
  onAdd: (item: PickerItem, presetId: string) => void
}

type StyleWords = Record<string, Record<string, { label: string; description: string }>>

/**
 * The side card beside the Add section list (Figma "Editor sidebars · Shopify copy", frame 86):
 * 20rem wide, the hovered section's picture, its name and one line of what it is for. The picture
 * is the static one from `bun run section-previews` when there is one (shown at once, so moving
 * between rows is instant), else our own section drawn live with sample content
 * (`LiveSectionPreview`), else an illustrated stand-in. The styles a section comes in sit under
 * the words. No room for it on a narrow window, where a click on the row still adds.
 */
export default function AddPickerPreview({ item, disabled, onAdd }: AddPickerPreviewProps) {
  // Hooks
  const copy = useCopy(customizeContent.addSection)
  const styleWords = useCopy(sectionPresetsContent)

  // Helpers
  /** A style's name and line in the member's language (the blocks package holds the English). */
  const wordsFor = (
    sectionType: string,
    presetId: string,
    fallback: { label: string; description: string },
  ) => (styleWords as unknown as StyleWords)[sectionType]?.[presetId] ?? fallback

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
      className="size-full rounded-md border-0"
    />
  )
  if ((type || (saved && !saved.thumbnail)) && hasSectionPicture(item.type)) {
    // The static picture first: no frame to build, so hovering from row to row is instant.
    picture = (
      <SectionPicture type={item.type} label={item.label} fit="tile" className="size-full" />
    )
  } else if (type) {
    // No picture yet: drawn live with sample content, the sketch above as its fallback.
    picture = (
      <LiveSectionPreview
        key={type}
        type={type}
        fit="pane"
        fallback={picture}
        className="size-full"
      />
    )
  } else if (saved?.thumbnail) {
    picture = (
      <span className="relative block size-full">
        <Image
          src={saved.thumbnail}
          alt=""
          fill
          sizes="20rem"
          className="object-cover object-top"
        />
      </span>
    )
  }
  return (
    <aside
      aria-label={item.label}
      className="glass-popover absolute top-0 left-[calc(100%+0.75rem)] z-10 hidden max-h-full w-80 flex-col gap-2.5 overflow-y-auto overscroll-contain rounded-lg p-2.5 lg:flex"
    >
      <div className="flex aspect-video shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {picture}
      </div>
      <div className="flex shrink-0 flex-col gap-1">
        <p className="text-caption leading-5 font-semibold text-foreground">{item.label}</p>
        {item.description ? (
          <p className="text-xs leading-[1.0625rem] text-muted-foreground">{item.description}</p>
        ) : null}
        {by ? <p className={CHROME_META}>{copy.by(by)}</p> : null}
      </div>
      {type && styles.length > 0 ? (
        <div className="flex shrink-0 flex-col gap-1.5">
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
                    <span className="flex aspect-[128/88] w-full overflow-hidden rounded-md border border-border bg-muted transition-colors group-hover/style:border-foreground">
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
    </aside>
  )
}
