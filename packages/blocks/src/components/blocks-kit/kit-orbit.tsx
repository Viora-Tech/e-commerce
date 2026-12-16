import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { ORBIT, ORBIT_PLACES } from './orbit-styles'

export type KitOrbitProps = {
  id?: string | undefined
  /** Orbit product blocks go round; every other block sits in the middle. */
  content: unknown
  /** Seconds for one turn. */
  seconds: number
  /** Three across on a phone, in place of one column. */
  phoneGrid?: boolean | undefined
  editing?: boolean | undefined
}

/**
 * Products going slowly round whatever sits in the middle, upright all the way, waiting while one
 * is pointed at. On a phone they stand in a column over the middle blocks. In the editor they hold
 * still, to be picked.
 */
export default function KitOrbit({
  id,
  content,
  seconds,
  phoneGrid,
  editing = false,
}: KitOrbitProps) {
  // Render logic
  const Content = asSlot(content)
  const time = Math.max(10, Math.min(600, Number(seconds) || 60))
  const style = { '--orbit-time': `${time}s` } as CSSProperties

  return (
    <div data-block-id={id} data-slot="orbit" style={style}>
      <Content
        className={`${ORBIT.stage} ${ORBIT_PLACES}${phoneGrid ? ` ${ORBIT.phoneGrid}` : ''}${editing ? ` ${ORBIT.held}` : ''}`}
        minEmptyHeight={240}
      />
    </div>
  )
}
