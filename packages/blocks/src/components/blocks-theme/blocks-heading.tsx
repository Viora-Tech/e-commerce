import type { ReactNode } from 'react'
import { type HeadingLook, headingType } from './blocks-look-styles'
import { presetOf, type TypePreset } from './blocks-theme-styles'

export type BlocksHeadingProps = {
  id?: string | undefined
  /** Plain text; a React node while typed into on the canvas. */
  text: ReactNode
  /** Typography preset: Heading 1 to 6 set the tag and size, Paragraph a plain line. */
  size: TypePreset
  /** The tag it is for search engines (h1 …), whatever its size; blank follows the preset. */
  level?: string | undefined
  /** In capitals, whatever the theme does with this heading. */
  caps?: boolean | undefined
  /** As large as a page title while it stays the heading it is (2.5 rem, 3 on a computer). */
  big?: boolean | undefined
  /** Big, tight and as typed; blank keeps the preset's own type. */
  look?: HeadingLook | undefined
}

/** A heading in the theme's heading font. */
export default function BlocksHeading({
  id,
  text,
  size,
  level,
  caps,
  big,
  look,
}: BlocksHeadingProps) {
  // Render logic
  const preset = presetOf(size, 'h3')
  const Tag = level ? presetOf(level, preset) : preset
  // base.css sizes headings by their tag, outside Tailwind's layers: its class keeps the chosen size.
  const sized = Tag === preset ? '' : ` ${preset}`
  if (!text) return null

  return (
    <Tag
      data-block-id={id}
      className={`${headingType(preset, look)}${sized}${caps ? ' uppercase!' : ''}${big ? ' text-[2.5rem]! leading-[1.2]! md:text-5xl!' : ''}`}
    >
      {text}
    </Tag>
  )
}
