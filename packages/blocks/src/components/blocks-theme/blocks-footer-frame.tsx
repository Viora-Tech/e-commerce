import BlocksSectionGroup from './blocks-section-group'
import {
  BK,
  type BlockColours,
  colourVars,
  hexColour,
  type SectionGroupProps,
} from './blocks-theme-styles'

export type BlocksFooterProps = SectionGroupProps & {
  id?: string | undefined
  /** The slot holding the footer's groups and blocks. */
  content: unknown
  /** Older saved footers kept their background here; `colours.background` wins. */
  background?: string | undefined
  colours?: BlockColours | undefined
}

/**
 * The Blocks theme's footer: a section that works like a group (`BlocksSectionGroup`), so its
 * own Layout settings place the groups and blocks put straight into it. A footer saved before
 * those settings draws as before: a page-width column.
 */
export default function BlocksFooterFrame({
  id,
  content,
  background,
  colours,
  ...layout
}: BlocksFooterProps) {
  // Render logic
  const fill = hexColour(colours?.background) ?? hexColour(background)

  return (
    <footer
      data-block-id={id}
      data-slot="blocks-footer"
      data-bk-root=""
      className={`bg-(--background) ${BK.body}`}
      style={{ ...colourVars({ ...colours, background: fill }), backgroundColor: fill }}
    >
      <BlocksSectionGroup content={content} {...layout} />
    </footer>
  )
}
