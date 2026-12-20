import { KitUnboxMotion } from '@commerce/blocks/parts'
import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { UNBOX } from './unbox-styles'

export type KitUnboxProps = {
  id?: string | undefined
  /** Any blocks and one Gift box, which holds the products. */
  content: unknown
  /** How many screens of scrolling the film takes. */
  length: number
  editing?: boolean | undefined
}

/**
 * Unboxing: on a computer the section stays on the screen while scrolling opens a gift box and
 * its products fly out to their places; the blocks before the box come in first, those after it
 * last. On a phone, with less motion, without scripts and in the editor it is just those blocks,
 * one under the other, with the products in a row.
 */
export default function KitUnbox({ id, content, length, editing = false }: KitUnboxProps) {
  // Render logic
  const Content = asSlot(content)
  const pin = Math.max(1, Math.min(5, Number(length) || 2.2))
  const style = { '--pin': pin, '--box-h': 'clamp(12.5rem,27svh,18.125rem)' } as CSSProperties

  return (
    <div
      data-block-id={id}
      data-slot="unbox"
      data-heading-no-mask=""
      className={UNBOX.host}
      style={style}
    >
      <div data-unbox="stage" className={UNBOX.stage}>
        <Content className={`${UNBOX.content} ${UNBOX.grow}`} minEmptyHeight={160} />
      </div>
      {editing ? null : <KitUnboxMotion />}
    </div>
  )
}
