import type { ReactNode } from 'react'
import RichCopy from '../rich-copy'
import { BK, HEADING_SIZE, presetOf, type TypePreset } from './blocks-theme-styles'

export type BlocksTextProps = {
  id?: string | undefined
  /** Richtext HTML (bold, italic, lists, links). */
  body: ReactNode | object
  /** Typography preset; Paragraph (muted body copy, the footer's tagline) by default. */
  preset?: TypePreset | undefined
}

/** Rich text in the theme's body font; a heading preset draws it in the heading font. */
export default function BlocksText({ id, body, preset }: BlocksTextProps) {
  // Render logic
  const type = presetOf(preset, 'p')
  const look =
    type === 'p' ? `${HEADING_SIZE.p} ${BK.muted}` : `${BK.heading} ${HEADING_SIZE[type]}`

  return (
    <div data-block-id={id} className={`${look} [&_a]:underline [&_p]:m-0 [&_p+p]:mt-2`}>
      <RichCopy value={body} />
    </div>
  )
}
