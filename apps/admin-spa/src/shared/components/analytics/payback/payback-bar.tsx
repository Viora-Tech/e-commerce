import { cn } from '@commerce/ui/lib/utils'
import { Progress } from '@commerce/ui/shadcn/progress'
import { formatCell } from '@/lib/report-format'

type PaybackBarProps = {
  /** Back ÷ Put in; null when nothing was put in. */
  value: number | null
}

/** The payback bar (full at 100%) and the percentage beside it. */
export default function PaybackBar({ value }: PaybackBarProps) {
  // Render logic
  const filled = value === null ? 0 : Math.min(100, Math.max(0, value * 100))
  return (
    <div className="flex items-center justify-end gap-2">
      <Progress
        value={filled}
        aria-label={formatCell('percent', value)}
        className={cn(
          'w-16 gap-0',
          value !== null && value >= 1 && '[&_[data-slot=progress-indicator]]:bg-success',
        )}
      />
      <span className="w-14 text-right tabular-nums">{formatCell('percent', value)}</span>
    </div>
  )
}
