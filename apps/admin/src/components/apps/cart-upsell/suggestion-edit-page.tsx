'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import SuggestionEditForm from './suggestion-edit-form'
import { isPicking, PICKING_POLL_MS, SUGGESTIONS_HREF } from './suggestions-types'

/** Change what the cart offers with one product: remove, add, put in order, or pick again. */
export default function CartUpsellSuggestionEditPage({ params }: AppPageProps) {
  // Hooks
  const copy = useCopy(cartUpsellSuggestionsContent)
  const found = useLoad(
    () => api.cartUpsell.getSuggestion({ productId: params.id ?? '' }),
    [params.id],
  )
  /** What picking again costs; null when AI is off, busy with a run, or out of credits. */
  const credits = useLoad(async () => {
    const [state, cost] = await Promise.all([
      api.cartUpsell.getSuggestions(),
      api.cartUpsell.estimateSuggestions(),
    ])
    return state.ai === 'ready' && !isPicking(state.run) && cost.one.fits ? cost.one.credits : null
  })
  /** This product's run while AI picks again. */
  const [runId, setRunId] = useState<string | null>(null)
  /** Grows when AI picked again, for a fresh form with the new picks. */
  const [version, setVersion] = useState(0)

  // Watches this product's run; when it ends, shows the new picks.
  useEffect(() => {
    if (!runId) return
    let gone = false
    const ask = async () => {
      try {
        const { run } = await api.cartUpsell.getSuggestions()
        if (run?.id !== runId || !isPicking(run)) {
          const next = await api.cartUpsell.getSuggestion({ productId: params.id ?? '' })
          if (gone) return
          if (run?.id === runId && run.left > 0) toast.error(copy.edit.pickFailed)
          found.setData(next)
          setVersion((n) => n + 1)
          setRunId(null)
          return
        }
      } catch {
        // Asks again below.
      }
      if (!gone) timer = setTimeout(ask, PICKING_POLL_MS)
    }
    let timer = setTimeout(ask, PICKING_POLL_MS)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [runId, params.id, found.setData, copy.edit.pickFailed])

  // Event handlers
  const handlePickAgain = async () => {
    try {
      setRunId(
        (await api.cartUpsell.pickSuggestions({ scope: 'one', productId: params.id ?? '' })).id,
      )
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Early returns
  const header = (
    <PageHeader
      title={copy.title}
      back={{ label: copy.backToList, href: SUGGESTIONS_HREF }}
      summary={copy.summary}
    />
  )
  if (found.failed && !found.data) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        {header}
        {found.notFound ? (
          <p className="text-body text-muted-foreground">{copy.edit.notFound}</p>
        ) : (
          <LoadFailedState
            size="page"
            heading={copy.loadFailed}
            failed={found.failed}
            onRetry={found.retry}
          />
        )}
      </div>
    )
  }
  if (!found.data) return <SectionPageSkeleton cards={2} title={copy.title} />

  // Render logic
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      {header}
      <SuggestionEditForm
        key={`${params.id}-${version}`}
        suggestion={found.data}
        picking={runId !== null}
        credits={credits.data}
        onPickAgain={handlePickAgain}
      />
    </div>
  )
}
