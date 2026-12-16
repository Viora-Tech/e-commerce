import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { MOSAIC } from './kit-mosaic-styles'

export type KitMosaicProps = {
  id?: string | undefined
  /** The Tile blocks. */
  content: unknown
  /** One row's height on a computer (px); a tablet's is a little less. */
  rowHeight: number
  gap: number
  /** Black tiles with a panel's corners and bigger words. */
  black?: boolean | undefined
}

const rem = (px: unknown, fallback: number, max: number) =>
  `${Number((Math.max(0, Math.min(typeof px === 'number' && Number.isFinite(px) ? px : fallback, max)) / 16).toFixed(4))}rem`

/** A mosaic of picture tiles, each with its own size (small, wide, tall or large). */
export default function KitMosaic({ id, content, rowHeight, gap, black }: KitMosaicProps) {
  // Render logic
  const Content = asSlot(content)
  const style = {
    '--km-row': rem(rowHeight, 300, 800),
    '--km-gap': rem(gap, 16, 96),
  } as CSSProperties

  return (
    <div
      data-block-id={id}
      data-slot="mosaic"
      className={black ? MOSAIC.black : undefined}
      style={style}
    >
      <Content className={MOSAIC.grid} minEmptyHeight={160} />
    </div>
  )
}
