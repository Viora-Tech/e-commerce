import type { ReactNode } from 'react'
import { BK, HEADING_SIZE, presetOf, type TypePreset } from './blocks-theme-styles'

export type BlocksHeadingProps = {
  id?: string | undefined
  /** Plain text; a React node while typed into on the canvas. */
  text: ReactNode
  /** Typography preset: Heading 1 to 6 set the tag and size, Paragraph a plain line. */
  size: TypePreset
}

/** A heading in the theme's heading font. */
export default function BlocksHeading({ id, text, size }: BlocksHeadingProps) {
  // Render logic
  const preset = presetOf(size, 'h3')
  const Tag = preset
  if (!text) return null

  return (
    <Tag data-block-id={id} className={`${BK.heading} ${HEADING_SIZE[preset]}`}>
      {text}
    </Tag>
  )
}
