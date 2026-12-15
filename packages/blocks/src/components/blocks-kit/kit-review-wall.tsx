'use client'

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { cx } from '../../slot-types'
import { WALL } from './review-styles'

type Half = { big: ReactNode; small: ReactNode }

export type KitReviewWallProps = {
  /** Every other review, and the ones between; each drawn big (rows) and small (columns). */
  odd: Half
  even: Half
  /** Seconds one pass takes. */
  speed: number
  /** The editor: nothing moves. */
  still: boolean
}

/** Pass times against `speed`: the second row and the last two columns go slower. */
const SLOWER = { row: 1.15, column: 1.3 }

/**
 * Review cards gliding past: four tilted columns on a computer, two rows in opposite directions on
 * a phone, waiting while pointed at. The page holds each card once per layout; the copies that make
 * the loop seamless are drawn when the wall comes near the screen.
 */
export default function KitReviewWall({ odd, even, speed, still }: KitReviewWallProps) {
  // Hooks
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        watch.disconnect()
        setNear(true)
      },
      { rootMargin: '1000px 0px' },
    )
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // Render logic
  const time = (slower: number) => ({ '--wall-time': `${speed * slower}s` }) as CSSProperties
  const row = (cards: ReactNode, back: boolean) => {
    const className = cx(WALL.rowCards, back && WALL.back, still && WALL.still)
    return (
      <div className={WALL.row} style={time(back ? SLOWER.row : 1)}>
        <div className={className}>{cards}</div>
        {near ? (
          <div aria-hidden="true" inert className={`${className} motion-reduce:hidden`}>
            {cards}
          </div>
        ) : null}
      </div>
    )
  }
  const column = (cards: ReactNode, back: boolean, slow: boolean, first = false) => {
    const className = cx(WALL.columnCards, back && WALL.back, still && WALL.still)
    return (
      <div className={WALL.column} style={time(slow ? SLOWER.column : 1)}>
        {first || near ? (
          <div className={className} aria-hidden={first ? undefined : true} inert={!first}>
            {cards}
          </div>
        ) : null}
        {near ? (
          <div aria-hidden="true" inert className={className}>
            {cards}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div ref={box} className="w-full">
      <div className={WALL.stage}>
        <div className={WALL.plane}>
          {column(odd.small, false, false, true)}
          {column(even.small, true, false)}
          {column(odd.small, false, true)}
          {column(even.small, true, true)}
        </div>
      </div>
      <div className={WALL.rows}>
        {row(odd.big, false)}
        {row(even.big, true)}
      </div>
    </div>
  )
}
