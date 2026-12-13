import type { ReactNode } from 'react'
import RichCopy from '../rich-copy'
import { BK } from './blocks-theme-styles'

export type BlocksTextProps = {
  id?: string | undefined
  /** Richtext HTML (bold, italic, lists, links). */
  body: ReactNode | object
}

/** Rich text in the theme's body font, muted, as the footer's tagline. */
export default function BlocksText({ id, body }: BlocksTextProps) {
  // Render logic
  return (
    <div
      data-block-id={id}
      className={`text-sm leading-relaxed ${BK.muted} [&_a]:underline [&_p]:m-0 [&_p+p]:mt-2`}
    >
      <RichCopy value={body} />
    </div>
  )
}
