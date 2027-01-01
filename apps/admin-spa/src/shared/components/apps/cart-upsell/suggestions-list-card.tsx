'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import PillTabs from '@/components/layout/pill-tabs'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import SuggestionsListRow from './suggestions-list-row'
import type { SuggestionListRow, SuggestionsState, SuggestionTab } from './suggestions-types'

type SuggestionsListCardProps = {
  counts: SuggestionsState['counts']
  /** When the counts were read: "Approve all" approves what was there then. */
  asOf: Date
  /** Products the run has finished: the list is read again as it grows. */
  picked: number
  onChanged: () => void
}

const TABS: SuggestionTab[] = ['to_check', 'needs_look', 'nothing_fits', 'live']
const PER_PAGE = 50

/** Every product with what the cart offers next to it, by state, to approve or change. */
export default function SuggestionsListCard({
  counts,
  asOf,
  picked,
  onChanged,
}: SuggestionsListCardProps) {
  // Hooks
  const { list: copy, failed, loadFailed } = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()
  // Opens on the first tab with something in it.
  const [tab, setTab] = useState<SuggestionTab>(() => TABS.find((t) => counts[t] > 0) ?? 'to_check')
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const rows = useLoad(
    () => api.cartUpsell.listSuggestions({ tab, page, perPage: PER_PAGE }),
    [tab, page, picked],
  )

  // Event handlers
  const handleTab = (next: SuggestionTab) => {
    // The open tab again: nothing would load, so the list must not be emptied.
    if (next === tab) return
    rows.setData(null)
    setTab(next)
    setPage(1)
  }
  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    try {
      toast.success(await work())
      // The last row of a page is gone: show the page before it.
      if (rows.data?.items.length === 1 && page > 1) setPage(page - 1)
      else rows.retry()
      onChanged()
    } catch (err) {
      toast.error(errorText(err, failed))
    } finally {
      setBusy(false)
    }
  }
  const handleApprove = (row: SuggestionListRow) =>
    run(async () => {
      await api.cartUpsell.approveSuggestion({ productId: row.productId })
      return copy.approved(row.title)
    })
  const handleApproveAll = () =>
    run(async () => {
      const { approved } = await api.cartUpsell.approveAllSuggestions({ asOf })
      setPage(1)
      return copy.approvedAll(approved)
    })

  // Render logic
  const total = rows.data?.total ?? 0
  const before = (page - 1) * PER_PAGE
  return (
    <DataCard className="h-auto overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="max-w-full min-w-0 overflow-x-auto">
          <PillTabs
            label={copy.label}
            tabs={TABS.map((t) => ({ value: t, label: copy.tabs[t], count: counts[t] }))}
            value={tab}
            onChange={handleTab}
          />
        </div>
        {tab === 'to_check' && counts.to_check > 0 ? (
          <Button size="sm" loading={busy} onClick={handleApproveAll}>
            {copy.approveAll(f.number(counts.to_check))}
          </Button>
        ) : null}
      </div>
      <div
        aria-hidden
        className="hidden gap-4 border-b border-line px-5 py-2 text-caption font-medium text-muted-foreground md:grid md:grid-cols-[15.6rem_minmax(0,1fr)_10rem]"
      >
        <span>{copy.product}</span>
        <span>{copy.shown}</span>
      </div>
      {rows.data ? (
        <ul className="divide-y divide-line" aria-busy={rows.loading}>
          {rows.data.items.map((row) => (
            <SuggestionsListRow
              key={row.productId}
              row={row}
              live={tab === 'live'}
              busy={busy}
              onApprove={() => handleApprove(row)}
            />
          ))}
        </ul>
      ) : null}
      {rows.data?.items.length === 0 ? (
        <p className="px-5 py-8 text-body text-muted-foreground">{copy.empty[tab]}</p>
      ) : null}
      {rows.data ? null : rows.failed ? (
        <LoadFailedState heading={loadFailed} failed={rows.failed} onRetry={rows.retry} />
      ) : (
        <div className="h-60" aria-hidden />
      )}
      {total > PER_PAGE ? (
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <p className="text-caption text-muted-foreground tabular-nums">
            {copy.range(
              f.number(before + 1),
              f.number(Math.min(total, before + PER_PAGE)),
              f.number(total),
            )}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {copy.previous}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={before + PER_PAGE >= total}
              onClick={() => setPage(page + 1)}
            >
              {copy.next}
            </Button>
          </div>
        </div>
      ) : null}
    </DataCard>
  )
}
