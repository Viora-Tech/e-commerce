'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Progress } from '@commerce/ui/shadcn/progress'
import DataCard from '@/components/layout/data-card'
import NoticeBar from '@/components/layout/notice-bar'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { isPicking, type SuggestionsState } from './suggestions-types'

type SuggestionsRunCardProps = {
  run: NonNullable<SuggestionsState['run']>
  busy: boolean
  /** AI is on and the credits cover what is left. */
  canRetry: boolean
  onStop: () => void
  onRetry: () => void
}

/** How far AI is while it picks; afterwards, only what it did not get to, with a way to retry. */
export default function SuggestionsRunCard({
  run,
  busy,
  canRetry,
  onStop,
  onRetry,
}: SuggestionsRunCardProps) {
  // Hooks
  const { run: copy } = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()

  // Early returns
  if (isPicking(run)) {
    const finished = run.done + run.failed
    return (
      <DataCard
        className="h-auto"
        title={run.status === 'queued' ? copy.queued : copy.running}
        subtitle={copy.leave}
        action={
          <Button variant="outline" size="sm" disabled={busy} onClick={onStop}>
            {copy.stop}
          </Button>
        }
      >
        <div className="flex flex-col gap-2">
          <Progress
            value={run.total ? (finished / run.total) * 100 : 0}
            aria-label={copy.running}
          />
          <p role="status" className="text-caption text-muted-foreground tabular-nums">
            {copy.progress(f.number(finished), f.number(run.total))}
          </p>
        </div>
      </DataCard>
    )
  }
  if (run.left === 0) return null

  // Render logic
  const why = run.status === 'cancelled' ? copy.stopped : run.error
  return (
    <NoticeBar
      action={
        canRetry ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={onRetry}>
            {copy.retry(run.left)}
          </Button>
        ) : null
      }
    >
      {[why, copy.left(run.left)].filter(Boolean).join(' ')}
    </NoticeBar>
  )
}
