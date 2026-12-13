import { asSlot } from '../../slot-types'
import { type SectionGroupProps, sectionLayout } from './blocks-theme-styles'

export type BlocksSectionGroupProps = SectionGroupProps & {
  /** The slot holding the section's groups and blocks. */
  content: unknown
  /** The empty slot's height in the editor, in px (Puck's drop zone). */
  minEmptyHeight?: number | undefined
}

/**
 * A section's content laid out like a Group block (the Footer now; a later Header or Hero puts
 * the same piece inside its own element): the page-width or full-width box with top and bottom
 * padding, and the flex row or column its blocks and groups sit in.
 */
export default function BlocksSectionGroup({
  content,
  minEmptyHeight = 96,
  ...layout
}: BlocksSectionGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const { outer, inner } = sectionLayout(layout)

  return (
    <div className={outer.className} style={outer.style}>
      <Content className={inner.className} style={inner.style} minEmptyHeight={minEmptyHeight} />
    </div>
  )
}
