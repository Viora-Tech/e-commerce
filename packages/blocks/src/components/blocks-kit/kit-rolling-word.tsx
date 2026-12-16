'use client'

import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from '../../use-reduced-motion'
import { HEADLINE } from './orbit-styles'

const EVERY_MS = 2200
const ROLL = { duration: 600, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' }
const STILL = { transform: 'none', opacity: 1 }

/**
 * One word that rolls up into the next while it is on screen. Search engines, screen readers and
 * reduced motion get the first word only.
 */
export default function KitRollingWord({ words }: { words: string[] }) {
  // Hooks
  const reduce = useReducedMotion()
  const box = useRef<HTMLSpanElement>(null)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    const el = box.current
    if (!el || reduce || words.length < 2) return
    let seen = false
    const watch = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting === true
    })
    watch.observe(el)
    const timer = window.setInterval(() => {
      if (seen && !document.hidden) setTurn((t) => t + 1)
    }, EVERY_MS)
    return () => {
      window.clearInterval(timer)
      watch.disconnect()
    }
  }, [reduce, words.length])

  useEffect(() => {
    const el = box.current
    if (!el || turn === 0) return
    el.querySelector('[data-in]')?.animate(
      [{ transform: 'translateY(100%)', opacity: 0 }, STILL],
      ROLL,
    )
    el.querySelector('[data-out]')?.animate(
      [STILL, { transform: 'translateY(-100%)', opacity: 0 }],
      { ...ROLL, fill: 'forwards' },
    )
  }, [turn])

  // Render logic
  const last = turn > 0 ? words[(turn - 1) % words.length] : null

  return (
    <>
      <span className="sr-only">{words[0]}</span>
      <span ref={box} aria-hidden="true" className={HEADLINE.words}>
        <span key={turn} data-in="">
          {words[turn % words.length]}
        </span>
        {last ? (
          <span key={turn - 1} data-out="">
            {last}
          </span>
        ) : null}
      </span>
    </>
  )
}
