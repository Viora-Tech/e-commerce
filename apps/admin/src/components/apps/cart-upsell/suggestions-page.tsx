'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import SuggestionsHowCard from './suggestions-how-card'
import SuggestionsListCard from './suggestions-list-card'
import SuggestionsNeverCard from './suggestions-never-card'
import SuggestionsNotUsed from './suggestions-not-used'
import SuggestionsPickCard, { type PickRequest } from './suggestions-pick-card'
import SuggestionsRunCard from './suggestions-run-card'
import { isPicking, PICKING_POLL_MS } from './suggestions-types'

/**
 * "Suggestions picked by AI": before the first run, what it costs and how it picks; after it,
 * the picks to check and approve come first. Shoppers see approved picks only.
 */
export default function CartUpsellSuggestionsPage() {
  // Hooks
  const copy = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()
  const state = useLoad(() => api.cartUpsell.getSuggestions())
  const [busy, setBusy] = useState(false)
  // Worked out again when a run ends: what is left, and what a product really cost.
  const estimate = useLoad(
    () => api.cartUpsell.estimateSuggestions(),
    [isPicking(state.data?.run ?? null)],
  )

  // While AI picks, each answer is a new `data`, which schedules the next question.
  useEffect(() => {
    if (!isPicking(state.data?.run ?? null)) return
    let gone = false
    const ask = () =>
      api.cartUpsell
        .getSuggestions()
        .then((next) => {
          if (!gone) state.setData(next)
        })
        .catch(() => {
          if (!gone) timer = setTimeout(ask, PICKING_POLL_MS)
        })
    let timer = setTimeout(ask, PICKING_POLL_MS)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [state.data, state.setData])

  // Event handlers
  const handleChanged = () => {
    state.retry()
    estimate.retry()
  }
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      state.retry()
      setBusy(false)
    }
  }
  const handlePick = (request: PickRequest) => run(() => api.cartUpsell.pickSuggestions(request))
  const handleStop = () => run(() => api.cartUpsell.stopSuggestions())

  // Early returns
  const back = { label: copy.back, href: routes.apps.page('cart-upsell') }
  if (state.failed && !state.data) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        <PageHeader title={copy.title} back={back} />
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={3} title={copy.title} />

  // Render logic
  const { data } = state
  const { counts, run: last } = data
  const picking = isPicking(last)
  const waiting = counts.to_check + counts.needs_look + counts.nothing_fits
  const picked = waiting + counts.live > 0
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      <PageHeader
        title={copy.title}
        back={back}
        summary={waiting > 0 ? copy.summaryPicked(f.number(waiting)) : copy.summary}
      />
      {last ? (
        <SuggestionsRunCard
          run={last}
          busy={busy}
          canRetry={data.ai === 'ready' && estimate.data?.retry.fits === true}
          onStop={handleStop}
          onRetry={() => handlePick({ scope: 'retry' })}
        />
      ) : null}
      {picked ? (
        <>
          {data.cart === 'used' ? null : <SuggestionsNotUsed why={data.cart} />}
          <SuggestionsListCard
            counts={counts}
            asOf={data.asOf}
            picked={last?.done ?? 0}
            onChanged={handleChanged}
          />
        </>
      ) : null}
      <SuggestionsPickCard
        ai={data.ai}
        estimate={estimate.data}
        failed={estimate.data ? false : estimate.failed}
        again={picked}
        busy={busy || picking}
        onPick={handlePick}
        onRetryEstimate={estimate.retry}
      />
      <SuggestionsHowCard switches={data.switches} onSaved={estimate.retry} />
      <SuggestionsNeverCard never={data.never} onSaved={handleChanged} />
    </div>
  )
}
