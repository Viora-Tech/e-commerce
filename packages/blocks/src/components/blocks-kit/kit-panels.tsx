import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { PANELS } from './kit-panels-styles'

export type KitPanelsProps = {
  id?: string | undefined
  /** The Panel blocks. */
  content: unknown
  /** Row height on a computer: at least, then 46% of the window width, at most (px). */
  minHeight: number
  maxHeight: number
  /** Each panel's height on a phone (px). */
  phoneHeight: number
  gap: number
  /** Big titles as typed over pictures that fill their panel, each with its own hairline. */
  big?: boolean | undefined
  /** How many times wider the open panel is than a closed one. */
  grow: number
}

const rem = (px: unknown, fallback: number, max: number) => {
  const n = typeof px === 'number' && Number.isFinite(px) ? px : fallback
  return `${Number((Math.max(0, Math.min(n, max)) / 16).toFixed(4))}rem`
}

/**
 * Expanding panels: a row of tall panels where the one under the pointer (the first, until then)
 * opens wide and the others narrow to slivers with their heading up the side; short full-width
 * rows on a phone. Pure CSS (`PANELS.row`), so it works before any script and in the editor.
 */
export default function KitPanels({
  id,
  content,
  minHeight,
  maxHeight,
  phoneHeight,
  gap,
  grow,
  big,
}: KitPanelsProps) {
  // Render logic
  const Content = asSlot(content)
  const low = rem(minHeight, 520, 1600)
  const high = rem(Math.max(minHeight, maxHeight), 680, 1600)
  const style = {
    '--kp-height': `clamp(${low}, ${big ? '40vw' : '46vw'}, ${high})`,
    '--kp-phone': rem(phoneHeight, 170, 800),
    '--kp-gap': rem(gap, 12, 96),
    '--kp-grow': String(Math.max(1, Math.min(8, Number(grow) || 1))),
  } as CSSProperties

  return (
    <div
      data-block-id={id}
      data-slot="panels"
      {...(big ? { 'data-panels-big': '' } : {})}
      style={style}
    >
      <Content
        className={big ? `${PANELS.row} ${PANELS.bigRow}` : PANELS.row}
        minEmptyHeight={160}
      />
    </div>
  )
}
