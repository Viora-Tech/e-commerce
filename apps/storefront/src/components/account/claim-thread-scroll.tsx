'use client'

import { type ReactNode, useEffect, useRef } from 'react'

type ClaimThreadScrollProps = {
  /** How many entries the thread has: a new one (after Send) scrolls to it again. */
  count: number
  label: string
  children: ReactNode
}

/** The chat's own scroll box: opens at the newest message, and follows when one is added. */
export default function ClaimThreadScroll({ count, label, children }: ClaimThreadScrollProps) {
  // Hooks
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    // `count` is read so a new message scrolls to it.
    if (el && count > 0) el.scrollTop = el.scrollHeight
  }, [count])

  // Render logic
  return (
    <section
      ref={box}
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
      tabIndex={0}
      className="-mx-1 max-h-[32rem] overflow-y-auto overscroll-contain rounded-ck px-1 py-1 outline-none focus-visible:[box-shadow:0_0_0_2px_var(--ck-ring)]"
    >
      {children}
    </section>
  )
}
