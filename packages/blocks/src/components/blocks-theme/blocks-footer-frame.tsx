import { customCssClass } from '../../section-settings'
import SectionCustomCss from '../section-custom-css'
import SectionReveal from '../section-reveal'
import BlocksHeroBackdrop from './blocks-hero-backdrop'
import type { SectionLookProps } from './blocks-section-frame'
import BlocksSectionGroup from './blocks-section-group'
import {
  BK,
  type BlockColours,
  colourVars,
  hexColour,
  type SectionGroupProps,
} from './blocks-theme-styles'

export type BlocksFooterProps = SectionGroupProps &
  SectionLookProps & {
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
  backgroundImage,
  overlay,
  entranceAnimation = 'none',
  customCss = '',
  ...layout
}: BlocksFooterProps) {
  // Render logic
  const fill = hexColour(colours?.background) ?? hexColour(background)
  const own = customCssClass(customCss)
  const picture = Boolean(backgroundImage?.url?.trim())
  const group = <BlocksSectionGroup content={content} {...layout} />
  // Wrapped only for a picture (the words go over it) or an entrance: a footer with neither
  // keeps the markup it always had.
  const body =
    entranceAnimation !== 'none' ? (
      <SectionReveal animation={entranceAnimation} className="relative">
        {group}
      </SectionReveal>
    ) : picture ? (
      <div className="relative">{group}</div>
    ) : (
      group
    )

  return (
    <footer
      data-block-id={id}
      data-slot="blocks-footer"
      data-bk-root=""
      className={`${picture ? 'relative ' : ''}overflow-x-clip bg-(--background) ${BK.body}${own ? ` ${own}` : ''}`}
      style={{ ...colourVars({ ...colours, background: fill }), backgroundColor: fill }}
    >
      {own ? <SectionCustomCss css={customCss} /> : null}
      <BlocksHeroBackdrop image={backgroundImage} overlay={overlay ?? 0} lazy />
      {body}
    </footer>
  )
}
