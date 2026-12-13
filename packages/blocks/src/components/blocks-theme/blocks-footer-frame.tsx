import { asSlot } from '../../slot-types'
import { BK, hexColour } from './blocks-theme-styles'

export type BlocksFooterProps = {
  id?: string | undefined
  /** The slot holding the footer's groups and blocks. */
  content: unknown
  paddingTop?: number | undefined
  paddingBottom?: number | undefined
  gap?: number | undefined
  /** A colour override; empty paints the theme's `--background`. */
  background?: string | undefined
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
}: BlocksFooterProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <footer
      data-block-id={id}
      data-slot="blocks-footer"
      className={`bg-(--background) ${BK.body}`}
      style={{ backgroundColor: hexColour(background) }}
    >
      <div
        className="mx-auto w-full max-w-[80rem] px-5 md:px-10"
        style={{ paddingTop: rem(paddingTop), paddingBottom: rem(paddingBottom) }}
      >
        <Content className="flex flex-col" style={{ gap: rem(gap) }} minEmptyHeight={96} />
      </div>
    </footer>
  )
}
