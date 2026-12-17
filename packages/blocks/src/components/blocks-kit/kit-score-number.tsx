'use client'

import { useEffect, useRef } from 'react'
import { useReducedMotion } from '../../use-reduced-motion'

const TIME_MS = 1400

/** A number that counts up from 0 the first time it is seen. The page itself holds the real one. */
export default function KitScoreNumber({ value, className }: { value: string; className: string }) {
  // Hooks
  const reduce = useReducedMotion()
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = box.current
    if (!el || reduce) return
    let frame = 0
    const target = Number(value)
    const decimals = value.split('.')[1]?.length ?? 0
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        watch.disconnect()
        const start = performance.now()
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / TIME_MS)
          el.textContent = t < 1 ? (target * (1 - (1 - t) ** 4)).toFixed(decimals) : value
          if (t < 1) frame = requestAnimationFrame(step)
        }
        frame = requestAnimationFrame(step)
      },
      { threshold: 0.6 },
    )
    watch.observe(el)
    return () => {
      watch.disconnect()
      cancelAnimationFrame(frame)
      el.textContent = value
    }
  }, [value, reduce])

  return (
    <span ref={box} className={className}>
      {value}
    </span>
  )
}
