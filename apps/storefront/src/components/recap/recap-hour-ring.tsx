import type { ReactNode } from 'react'

type RecapHourRingProps = {
  /** Orders per hour of the day, 0 to 23. */
  hours: number[]
  label: string
  children?: ReactNode
}

/** Layers of each hour's segment, inside out. */
const LAYERS = 5

/** An arc of one hour on one layer, as an SVG path. */
function arc(h: number, layer: number): string {
  const r = 64 + layer * 11
  const mid = (h / 24) * 2 * Math.PI - Math.PI / 2
  const half = (Math.PI / 24) * 0.78
  const p = (a: number) => `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`
  return `M ${p(mid - half)} A ${r} ${r} 0 0 1 ${p(mid + half)}`
}

/** How many layers an hour lights: none without orders, then 1 to 5 by its share of the busiest. */
function lit(n: number, most: number): number {
  return n > 0 ? Math.max(1, Math.round((n / most) * LAYERS)) : 0
}

/**
 * The shopper-type clock (Figma 8 "05 Shopper type"): 24 hour segments round a ring, midnight at
 * the top; the more orders in an hour, the more of its layers glow violet, from the outside in.
 */
export default function RecapHourRing({ hours, label, children }: RecapHourRingProps) {
  const most = Math.max(1, ...hours)
  return (
    <div className="relative aspect-square w-[16.5rem] lg:w-[24rem]">
      <svg viewBox="-125 -125 250 250" role="img" aria-label={label} className="size-full">
        {hours.map((n, h) =>
          Array.from({ length: LAYERS }, (_, k) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: 24 hours × 5 fixed layers.
              key={`${h}-${k}`}
              d={arc(h, k)}
              fill="none"
              strokeWidth={8}
              className={k >= LAYERS - lit(n, most) ? 'stroke-recap-violet' : 'stroke-recap-line'}
            />
          )),
        )}
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {children}
        </div>
      ) : null}
    </div>
  )
}
