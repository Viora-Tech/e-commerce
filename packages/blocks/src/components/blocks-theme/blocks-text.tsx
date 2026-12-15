import type { ReactNode } from 'react'
import RichCopy from '../rich-copy'
import { BK, HEADING_SIZE, presetOf, TEXT_LOOK, type TypePreset } from './blocks-theme-styles'

export type BlocksTextProps = {
  id?: string | undefined
  /** Richtext HTML (bold, italic, lists, links). */
  body: ReactNode | object
  /** Typography preset; Paragraph (muted body copy, the footer's tagline) by default. */
  preset?: TypePreset | undefined
  /** Paragraph colour: soft (the muted text colour, the default), the text colour or the accent. */
  tone?: 'muted' | 'full' | 'accent' | undefined
  /** A paragraph's size: larger, small spaced capitals, or smaller bold ones. */
  look?: keyof typeof TEXT_LOOK | undefined
}

/** Rich text in the theme's body font; a heading preset draws it in the heading font. */
export default function BlocksText({ id, body, preset, tone, look }: BlocksTextProps) {
  // Render logic
  const type = presetOf(preset, 'p')
  const paragraph = (look && TEXT_LOOK[look]) || HEADING_SIZE.p
  const colour =
    tone === 'full' ? 'text-(--foreground)' : tone === 'accent' ? 'text-(--primary)' : BK.muted
  const classes = type === 'p' ? `${paragraph} ${colour}` : `${BK.heading} ${HEADING_SIZE[type]}`

  return (
    <div data-block-id={id} className={`${classes} [&_a]:underline [&_p]:m-0 [&_p+p]:mt-2`}>
      <RichCopy value={body} />
    </div>
  )
}
