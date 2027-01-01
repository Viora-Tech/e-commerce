'use client'

import type { TargetSuggestion } from '@commerce/api'
import { TargetIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import DialogContent from '@/components/layout/dialog-content'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { homePageContent } from '@/data/home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { formatTargetValue, periodLabel } from './target-format'

type TargetSuggestionsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** "Use": opens Create target filled in with this suggestion. */
  onUse: (suggestion: TargetSuggestion) => void
}

type Loaded = { list: TargetSuggestion[] } | { failed: true } | null

/**
 * Suggested targets: three or four goals for this month worked out on the server from the
 * store's past numbers, each with how it was reached and a Use button.
 */
export default function TargetSuggestionsDialog({
  open,
  onOpenChange,
  onUse,
}: TargetSuggestionsDialogProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)
  const home = useCopy(homePageContent)
  const fmt = useFormat()
  const [loaded, setLoaded] = useState<Loaded>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    setLoaded(null)
    api.analytics.targets
      .suggestions()
      .then((list) => {
        if (live) setLoaded({ list })
      })
      .catch(() => {
        if (live) setLoaded({ failed: true })
      })
    return () => {
      live = false
    }
  }, [open])

  // Render logic
  const c = copy.suggestions
  let body = (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  )
  if (loaded && 'failed' in loaded) {
    body = <EmptyState variant="plain" size="sm" body={c.failed} />
  } else if (loaded && loaded.list.length === 0) {
    body = <EmptyState variant="plain" size="sm" body={c.empty} />
  } else if (loaded) {
    body = (
      <ul className="flex flex-col divide-y rounded-lg border">
        {loaded.list.map((s) => (
          <li key={s.metric} className="flex items-center gap-3 px-3 py-2.5">
            <TargetIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body font-medium text-ink-strong">
                {home.sales.metrics[s.metric]}: {formatTargetValue(fmt, s.metric, s.targetValue)}
                <span className="font-normal text-muted-foreground">
                  {' · '}
                  {periodLabel(fmt, s.period)}
                </span>
              </span>
              <span className="truncate text-caption text-muted-foreground">
                {c.basis[s.basis](formatTargetValue(fmt, s.metric, s.base))}
              </span>
            </div>
            <Button variant="outline" size="sm" onClick={() => onUse(s)}>
              {c.use}
            </Button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{c.title}</DialogTitle>
          <DialogDescription>{c.body}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}
