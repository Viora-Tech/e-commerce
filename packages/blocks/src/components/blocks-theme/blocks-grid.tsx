import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import {
  GRID_COLUMNS,
  GRID_DIM,
  GRID_LINES,
  GRID_LINES_PHONE,
  GRID_PHONE,
  GRID_TABLET,
} from './blocks-commerce-styles'

type BlocksGridProps = {
  id?: string | undefined
  content: unknown
  columns?: number | undefined
  phoneColumns?: number | undefined
  /** Columns on a tablet; blank follows the computer's, at most 3. */
  tabletColumns?: number | undefined
  /** Gap between items, px. */
  gap?: number | undefined
  /** Gap on a phone, px; blank keeps the gap. With `lines`, it parts the columns alone. */
  phoneGap?: number | undefined
  /** Hairlines between the cells (with no gap). */
  lines?: boolean | undefined
  /** Pointing at one cell softens the others. */
  dimOthers?: boolean | undefined
  /** The first block takes two columns (a footer's About us). */
  firstWide?: boolean | undefined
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
  tabletColumns,
  gap = 24,
  phoneGap,
  lines,
  dimOthers,
  firstWide,
}: BlocksGridProps) {
  // Render logic
  const Content = asSlot(content)
  const cols = Math.min(6, Math.max(1, Math.round(columns)))
  const phone = phoneColumns === 2 ? 2 : 1
  const extra = `${GRID_TABLET[Number(tabletColumns)] ?? ''}${lines ? ` ${GRID_LINES}` : ''}${dimOthers ? ` ${GRID_DIM}` : ''}${firstWide ? ' lg:[&>*:first-child]:col-span-2' : ''}`
  const small = typeof phoneGap === 'number'
  const style = {
    '--grid-gap': `${Math.min(gap, 96) / 16}rem`,
    ...(small ? { '--grid-phone-gap': `${Math.max(0, Math.min(phoneGap, 96)) / 16}rem` } : {}),
  } as CSSProperties

  return (
    <div
      data-block-id={id}
      data-slot="blocks-grid"
      className={lines ? 'w-full overflow-hidden' : 'w-full'}
    >
      <Content
        className={`grid w-full gap-(--grid-gap) ${GRID_PHONE[phone]} ${GRID_COLUMNS[cols]}${extra}${small ? ` ${lines ? GRID_LINES_PHONE : 'max-md:gap-(--grid-phone-gap)!'}` : ''}`}
        style={style}
        minEmptyHeight={96}
      />
    </div>
  )
}
