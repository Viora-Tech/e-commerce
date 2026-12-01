import { cn } from '@commerce/ui/lib/utils'

type TargetRingProps = {
  /** Whole percent of the target; null draws an empty ring with "— %". */
  progress: number | null
  /** Reached: the ring turns green. */
  done?: boolean
  label: string
}

const R = 42
const LENGTH = 2 * Math.PI * R

/** The progress ring in the middle of a target card, the percent in its centre. */
export default function TargetRing({ progress, done, label }: TargetRingProps) {
  // Render logic
  const share = progress === null ? 0 : Math.min(Math.max(progress, 0), 100) / 100

  return (
    <div className="relative mx-auto size-28" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="8" className="stroke-muted" />
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={LENGTH}
          strokeDashoffset={LENGTH * (1 - share)}
          className={cn(
            'transition-[stroke-dashoffset] duration-500',
            share === 0 ? 'stroke-transparent' : done ? 'stroke-success' : 'stroke-chart-1',
          )}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-stat-md text-ink-strong tabular-nums">
        {progress === null ? '— %' : `${progress}%`}
      </span>
    </div>
  )
}
