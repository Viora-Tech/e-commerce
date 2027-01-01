'use client'

import type { StoreActivityRow } from '@commerce/core'
import { Filter, History } from '@commerce/ui/icons'
import { Dialog, DialogContent, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import EmptyState from '@/components/layout/empty-state'
import { marketsContent } from '@/data/markets'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

type MarketActivityDialogProps = {
  /** The market whose changes to list. */
  marketId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * More actions › View activity, as Shopify's: a wide "Store activity log" with the filter
 * "Resource is Market" already on, listing what members changed on this market, newest first.
 */
export default function MarketActivityDialog({
  marketId,
  open,
  onOpenChange,
}: MarketActivityDialogProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const fmt = useFormat()
  const [rows, setRows] = useState<StoreActivityRow[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open) return
    let live = true
    setRows(null)
    setFailed(false)
    api.activityLog
      .list({ resourceId: marketId, limit: 100 })
      .then((res) => {
        if (live) setRows(res.rows)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [open, marketId])

  // Render logic
  const a = copy.page.activity

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[60rem]">
        <DialogTitle className="flex items-center gap-2 border-b px-4 py-3 text-body font-semibold">
          <History aria-hidden="true" className="size-4 text-muted-foreground" />
          {a.title}
        </DialogTitle>
        <div className="flex items-center gap-2 border-b px-4 py-2 text-caption">
          <Filter aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5">
            {a.filter}
            <span className="rounded bg-info-soft px-1 text-info">{a.resource}</span>
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <EmptyState variant="plain" body={a.failed} />
          ) : rows === null ? (
            <div className="flex flex-col gap-2 p-4" role="status" aria-label={a.title}>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState heading={a.empty} body={a.emptyBody} />
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-4 py-3 text-body">
                  <span className="min-w-0 flex-1">
                    <span className="block text-ink-strong">{r.summary}</span>
                    {r.actorName || r.actorEmail ? (
                      <span className="text-caption text-muted-foreground">
                        {a.by(r.actorName ?? r.actorEmail ?? '')}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                    {fmt.dateTime(r.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
