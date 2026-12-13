import type { ReactNode } from 'react'
import { BK, HEADING_SIZE } from './blocks-theme-styles'

export type BlocksHeadingProps = {
  id?: string | undefined
  /** Plain text; a React node while typed into on the canvas. */
  text: ReactNode
  size: 'h1' | 'h2' | 'h3'
}

/** A heading in the theme's heading font; H1 to H3 set both the tag and the size. */
export default function BlocksHeading({ id, text, size }: BlocksHeadingProps) {
  // Render logic
  const Tag = size === 'h1' || size === 'h2' ? size : 'h3'
  if (!text) return null

  return (
    <Tag data-block-id={id} className={`${BK.heading} ${HEADING_SIZE[Tag]}`}>
      {text}
    </Tag>
  )
}
