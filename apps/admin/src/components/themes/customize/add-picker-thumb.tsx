import Image from 'next/image'
import type { PickerItem } from '@/lib/customize-add-picker'
import SectionIcon from './section-icon'
import SectionPicture, { hasSectionPicture } from './section-picture'

type AddPickerThumbProps = {
  item: PickerItem
}

const BOX =
  'relative flex h-7 w-10 shrink-0 overflow-hidden rounded-md border border-border bg-muted'

/**
 * The small picture left of a name in the Add popover's Sections list: the static picture from
 * `bun run section-previews` (or a saved section's own thumbnail), else the section's glyph on
 * the same small tile. Static files only; the large preview is the one drawn live.
 */
export default function AddPickerThumb({ item }: AddPickerThumbProps) {
  // Render logic
  const type = item.add.kind === 'type' ? item.add.type : null
  if (type && hasSectionPicture(type)) {
    return <SectionPicture type={type} label={item.label} fit="tile" className={BOX} />
  }
  const thumbnail = item.add.kind === 'saved' ? item.add.section.thumbnail : null
  if (thumbnail) {
    return (
      <span aria-hidden className={BOX}>
        <Image src={thumbnail} alt="" fill sizes="2.5rem" className="object-cover object-top" />
      </span>
    )
  }
  return (
    <span aria-hidden className={`${BOX} items-center justify-center`}>
      <SectionIcon type={item.type} handle={item.handle} className="size-4 text-muted-foreground" />
    </span>
  )
}
