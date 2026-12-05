'use client'

import { useEffect, useState } from 'react'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'

type AssistantLoadingProps = {
  /** What the assistant is doing ("Checking sales…"). */
  label: string
}

/*
 * Beautiful UI "Loading State", Dots variant (MIT, beautifului.dev): a 3×3 grid of dots with a
 * chevron wave running right, the 650ms cycle shorter than the sweep so two fronts are always
 * in flight. Delays are (column + distance from the middle row) × 90ms; static classes so
 * Tailwind sees them.
 */
const DELAY = [
  '[animation-delay:0ms]',
  '[animation-delay:90ms]',
  '[animation-delay:180ms]',
  '[animation-delay:270ms]',
]
const CELLS = Array.from({ length: 9 }, (_, i) => {
  const row = Math.floor(i / 3)
  const col = i % 3
  return DELAY[col + Math.abs(row - 1)] ?? DELAY[0]
})

/**
 * Shown while the first words of an answer are on their way: the dot loader, a shimmering
 * status line and the seconds since the question went out. Reduced motion stills the dots
 * and the shimmer; the timer still ticks.
 */
export default function AssistantLoading({ label }: AssistantLoadingProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const [tenths, setTenths] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTenths((t) => t + 1), 100)
    return () => clearInterval(timer)
  }, [])

  // Render logic
  const seconds = tenths / 10
  const elapsed =
    seconds < 60 ? seconds.toFixed(1) : `${Math.floor(seconds / 60)}m ${(seconds % 60).toFixed(1)}`

  return (
    <div role="status" className="flex w-fit items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid shrink-0 grid-cols-[repeat(3,0.25rem)] gap-[0.094rem]"
      >
        {CELLS.map((delay, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed 3×3 grid
            key={i}
            className={`size-1 rounded-full bg-foreground opacity-15 animate-pixel-on motion-reduce:animate-none ${delay}`}
          />
        ))}
      </span>
      <span className="bg-[linear-gradient(90deg,var(--muted-foreground)_35%,var(--foreground)_50%,var(--muted-foreground)_65%)] bg-size-[200%_100%] bg-clip-text text-body font-medium text-transparent animate-shimmer-text motion-reduce:animate-none">
        {label}
      </span>
      <span className="font-mono text-caption text-muted-foreground tabular-nums">
        {copy.panel.elapsed(elapsed)}
      </span>
    </div>
  )
}
