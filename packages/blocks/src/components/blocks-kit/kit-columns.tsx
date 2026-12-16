import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { COLUMNS, COLUMNS_COUNT, COLUMNS_RATIO } from './kit-columns-styles'

export type KitColumnsProps = {
  id?: string | undefined
  /** The columns: one Group each. */
  content: unknown
  /** How many sit side by side on a computer, 2 to 4. */
  columns: number
  /** The two columns' widths (`1:1`, `2:1`, `1:2`); three and four are equal. */
  ratio?: string | undefined
  /** Space between columns, px. */
  gap: number
  /** On a phone: under each other, or one sideways row. */
  phone?: 'stack' | 'scroll' | undefined
}

/** Columns side by side, each a Group holding any blocks (Figma frame 95). */
export default function KitColumns({
  id,
  content,
  columns,
  ratio,
  gap,
  phone = 'stack',
}: KitColumnsProps) {
  // Render logic
  const Content = asSlot(content)
  const tracks =
    COLUMNS_COUNT[Math.round(columns)] ?? COLUMNS_RATIO[ratio ?? ''] ?? COLUMNS_RATIO['1:1']
  const style = { '--kit-gap': `${Math.max(0, Math.min(gap, 96)) / 16}rem` } as CSSProperties

  return (
    <div data-block-id={id} data-slot="columns" className="w-full min-w-0">
      <Content
        className={`${COLUMNS.base} ${phone === 'scroll' ? COLUMNS.scroll : COLUMNS.stack} ${tracks}`}
        style={style}
        minEmptyHeight={96}
      />
    </div>
  )
}
