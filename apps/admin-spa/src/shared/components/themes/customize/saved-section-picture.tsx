import type { CustomSection } from '@commerce/core/theme'
import Image from '@/components/layout/app-image'
import SectionPicture, { hasSectionPicture } from './section-picture'
import SectionPreview from './section-preview'

type SavedSectionPictureProps = { section: CustomSection }

/** A saved section's 4rem picture: its first image, else its kind's picture, else a sketch. */
export default function SavedSectionPicture({ section }: SavedSectionPictureProps) {
  // Render logic
  const { type, props } = section.block
  const handle = typeof props?.sectionType === 'string' ? props.sectionType : undefined
  let picture = <SectionPreview type={type} handle={handle} className="size-full border-0" />
  if (section.thumbnail)
    picture = (
      <Image src={section.thumbnail} alt="" fill sizes="4rem" className="object-cover object-top" />
    )
  else if (hasSectionPicture(type))
    picture = <SectionPicture type={type} label={section.name} fit="tile" className="size-full" />

  return (
    <span aria-hidden className="relative h-9 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
      {picture}
    </span>
  )
}
