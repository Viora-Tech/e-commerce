import type { ReactNode } from 'react'

type RecapDayRingProps = {
  /** Days of the year with an order (0 = 1 January). */
  orderDays: number[]
  daysInYear: number
  label: string
  /** What sits in the middle of the ring. */
  children?: ReactNode
  className?: string
}

/** Radius of the ring the day marks sit on, in the 320-unit drawing. */
const R = 100

/** One mark's end points: short grey for a day, long violet for an order day. */
function mark(day: number, total: number, order: boolean) {
  const a = (day / total) * 2 * Math.PI - Math.PI / 2
  const [r1, r2] = order ? [90, 140] : [95, 108]
  const c = Math.cos(a)
  const s = Math.sin(a)
  // Rounded so the server's and the browser's numbers match when the page hydrates.
  const at = (n: number) => Math.round(n * 100) / 100
  return { x1: at(r1 * c), y1: at(r1 * s), x2: at(r2 * c), y2: at(r2 * s) }
}

/**
 * The year as a ring (Figma 8 "01 Your year"): one mark per day, the order days long and violet,
 * starting at the top on 1 January and going round clockwise.
 */
export default function RecapDayRing({
  orderDays,
  daysInYear,
  label,
  children,
  className = '',
}: RecapDayRingProps) {
  const orders = new Set(orderDays)
  return (
    <div className={`relative aspect-square ${className}`}>
      <svg viewBox="-160 -160 320 320" role="img" aria-label={label} className="size-full">
        <circle r={R} fill="none" className="stroke-recap-line" strokeWidth={1.5} />
        {Array.from({ length: daysInYear }, (_, d) =>
          orders.has(d) ? null : (
            <line
              // biome-ignore lint/suspicious/noArrayIndexKey: one mark per day of the year, never reordered.
              key={d}
              {...mark(d, daysInYear, false)}
              className="stroke-recap-muted/70"
              strokeWidth={1}
            />
          ),
        )}
        {orderDays.map((d) => (
          <line
            key={d}
            {...mark(d, daysInYear, true)}
            className="stroke-recap-lilac"
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        ))}
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {children}
        </div>
      ) : null}
    </div>
  )
}
