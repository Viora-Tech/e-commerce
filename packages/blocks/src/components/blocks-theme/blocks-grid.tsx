import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { GRID_COLUMNS, GRID_PHONE } from './blocks-commerce-styles'

type BlocksGridProps = {
  id?: string | undefined
  content: unknown
  columns?: number | undefined
  phoneColumns?: number | undefined
  /** Gap between items, px. */
  gap?: number | undefined
}

/**
 * A grid group: its blocks in equal columns (1 to 6 on a computer, at most 3 on a tablet, 1 or 2
 * on a phone), each row as tall as its tallest item.
 */
export default function BlocksGrid({
  id,
  content,
  columns = 3,
  phoneColumns = 1,
  gap = 24,
}: BlocksGridProps) {
  // Render logic
  const Content = asSlot(content)
  const cols = Math.min(6, Math.max(1, Math.round(columns)))
  const phone = phoneColumns === 2 ? 2 : 1
  const style = { '--grid-gap': `${Math.min(gap, 96) / 16}rem` } as CSSProperties

  return (
    <div data-block-id={id} data-slot="blocks-grid" className="w-full">
      <Content
        className={`grid w-full gap-(--grid-gap) ${GRID_PHONE[phone]} ${GRID_COLUMNS[cols]}`}
        style={style}
        minEmptyHeight={96}
      />
    </div>
  )
}
