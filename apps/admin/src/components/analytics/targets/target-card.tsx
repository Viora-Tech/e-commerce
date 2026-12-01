import type { TargetStatus } from '@commerce/core/home-metrics'
import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy } from '@/hooks/use-copy'
import { DASH_CARD } from '../analytics-styles'
import TargetRing from './target-ring'

type TargetCardProps = {
  name: string
  status: TargetStatus
  /** Whole percent of the target; null before there is a figure ("— %"). */
  progress: number | null
  /** The figures under the ring, already formatted; null shows "—". */
  current: string | null
  target: string
  period: string
  daysLeft: number
  /** The ⋯ menu on a dashboard card; none in the editor's preview. */
  menu?: ReactNode
  className?: string
}

const TONE: Record<TargetStatus, ChipTone> = {
  draft: 'neutral',
  scheduled: 'info',
  on_track: 'success',
  behind: 'attention',
  achieved: 'success',
  ended: 'neutral',
}

/**
 * Shopify's target card: the name and its status chip, the progress ring, and Current · Target ·
 * Time period · Days left across the foot. The same card shows on the dashboard and in Create
 * target's preview.
 */
export default function TargetCard({
  name,
  status,
  progress,
  current,
  target,
  period,
  daysLeft,
  menu,
  className,
}: TargetCardProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)

  // Render logic
  const facts = [
    { label: copy.current, value: current ?? '—' },
    { label: copy.target, value: target },
    { label: copy.timePeriod, value: period },
    { label: copy.daysLeft, value: String(daysLeft) },
  ]

  return (
    <div className={cn(DASH_CARD, 'gap-4', className)}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-body font-semibold text-ink-strong">{name}</span>
        <StatusChip tone={TONE[status]}>{copy.status[status]}</StatusChip>
        {menu ? <div className="ml-auto shrink-0">{menu}</div> : null}
      </div>
      <TargetRing
        progress={progress}
        done={status === 'achieved'}
        label={copy.progress(progress === null ? '—' : `${progress}%`)}
      />
      <dl className="grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="truncate text-caption text-muted-foreground">{f.label}</dt>
            <dd className="truncate text-body font-medium text-ink-strong tabular-nums">
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
