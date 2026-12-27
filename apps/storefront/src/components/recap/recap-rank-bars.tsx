type RecapRankBarsProps = {
  /** The customer's step: top 1, 5, 10 or 25 percent. */
  topPercent: number
  you: string
  label: string
}

/** How many slices of shoppers the picture shows. */
const BARS = 60

/** A gentle rising curve: each bar is a slice of shoppers, fewer orders on the left. */
const height = (i: number) => 8 + (i / (BARS - 1)) ** 3 * 42

/**
 * The rank picture (Figma 8 "04 Rank"): about sixty grey bars rising left to right, and one tall
 * violet bar where the customer stands.
 */
export default function RecapRankBars({ topPercent, you, label }: RecapRankBarsProps) {
  const at = Math.min(BARS - 1, Math.round((1 - topPercent / 100) * (BARS - 1)))
  return (
    <div
      role="img"
      aria-label={label}
      className="flex h-[11rem] w-full items-end justify-between lg:h-[16rem]"
    >
      {Array.from({ length: BARS }, (_, i) =>
        i === at ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed slices in rank order.
          <div key={i} className="relative h-full w-[0.125rem] bg-recap-lilac">
            <span className="absolute -top-5 left-1/2 -translate-x-1/2 font-recap-body text-[0.6875rem] text-recap-lilac">
              {you}
            </span>
          </div>
        ) : (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed slices in rank order.
            key={i}
            className="w-[0.125rem] bg-recap-muted/60"
            style={{ height: `${height(i)}%` }}
          />
        ),
      )}
    </div>
  )
}
