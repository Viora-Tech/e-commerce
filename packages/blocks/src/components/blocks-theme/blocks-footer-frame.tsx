import { asSlot } from '../../slot-types'
import { BK, type BlockColours, colourVars, FOOTER_INNER, hexColour } from './blocks-theme-styles'

export type BlocksFooterProps = {
  id?: string | undefined
  /** The slot holding the footer's groups and blocks. */
  content: unknown
  paddingTop?: number | undefined
  paddingBottom?: number | undefined
  gap?: number | undefined
  /** Older saved footers kept their background here; `colours.background` wins. */
  background?: string | undefined
  colours?: BlockColours | undefined
}

const rem = (px: number | undefined) =>
  typeof px === 'number' && px > 0 ? `${Number((Math.min(px, 240) / 16).toFixed(4))}rem` : undefined

/** The Blocks theme's footer: the page-width column its groups and blocks stack in. */
export default function BlocksFooterFrame({
  id,
  content,
  paddingTop,
  paddingBottom,
  gap,
  background,
  colours,
}: BlocksFooterProps) {
  // Render logic
  const Content = asSlot(content)
  const fill = hexColour(colours?.background) ?? hexColour(background)

  return (
    <footer
      data-block-id={id}
      data-slot="blocks-footer"
      data-bk-root=""
      className={`bg-(--background) ${BK.body}`}
      style={{ ...colourVars({ ...colours, background: fill }), backgroundColor: fill }}
    >
      <div
        className={FOOTER_INNER.className}
        style={{
          ...FOOTER_INNER.style,
          paddingTop: rem(paddingTop),
          paddingBottom: rem(paddingBottom),
        }}
      >
        <Content className="flex flex-col" style={{ gap: rem(gap) }} minEmptyHeight={96} />
      </div>
    </footer>
  )
}
