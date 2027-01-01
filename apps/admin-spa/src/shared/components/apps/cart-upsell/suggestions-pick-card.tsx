'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import type { LoadFailure } from '@/hooks/use-load'
import { routes } from '@/lib/routes'
import SuggestionsAgainDialog from './suggestions-again-dialog'
import SuggestionsCost from './suggestions-cost'
import type { SuggestionsEstimate, SuggestionsState } from './suggestions-types'

export type PickRequest = { scope: 'all' | 'try' | 'retry'; includeApproved?: boolean }

type SuggestionsPickCardProps = {
  ai: SuggestionsState['ai']
  /** Null while it is worked out. */
  estimate: SuggestionsEstimate | null
  failed: LoadFailure | false
  /** Something was picked before, so the list above has the page's main button. */
  again: boolean
  busy: boolean
  onPick: (request: PickRequest) => void
  onRetryEstimate: () => void
}

/** What picking costs, worked out from this shop's own pages, and the buttons that start it. */
export default function SuggestionsPickCard({
  ai,
  estimate,
  failed,
  again,
  busy,
  onPick,
  onRetryEstimate,
}: SuggestionsPickCardProps) {
  // Hooks
  const { pick: copy } = useCopy(cartUpsellSuggestionsContent)
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleStart = () => (estimate?.kept ? setAsking(true) : onPick({ scope: 'all' }))
  const handleAgain = (includeApproved: boolean) => {
    setAsking(false)
    onPick({ scope: 'all', includeApproved })
  }

  // Render logic
  const title = again ? copy.againTitle : copy.title
  const subtitle = again ? copy.againBody : copy.body
  if (ai !== 'ready') {
    return (
      <DataCard title={title} subtitle={subtitle} className="h-auto">
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-foreground">
            {ai === 'ai_off' ? copy.aiOff : copy.featureOff}
          </p>
          {ai === 'feature_off' ? (
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={routes.settings.ai()} />}
            >
              {copy.turnOn}
            </Button>
          ) : null}
        </div>
      </DataCard>
    )
  }
  if (failed || !estimate) {
    return (
      <DataCard title={title} subtitle={subtitle} className="h-auto">
        {failed ? (
          <LoadFailedState
            heading={copy.estimateFailed}
            failed={failed}
            onRetry={onRetryEstimate}
          />
        ) : (
          <p className="text-body text-muted-foreground">{copy.estimating}</p>
        )}
      </DataCard>
    )
  }
  return (
    <DataCard title={title} subtitle={subtitle} className="h-auto">
      {estimate.allAgain.products === 0 ? (
        <p className="text-body text-foreground">{copy.noProducts}</p>
      ) : (
        <SuggestionsCost
          estimate={estimate}
          again={again}
          busy={busy}
          onStart={handleStart}
          onTry={() => onPick({ scope: 'try' })}
        />
      )}
      {asking ? (
        <SuggestionsAgainDialog
          estimate={estimate}
          onClose={() => setAsking(false)}
          onConfirm={handleAgain}
        />
      ) : null}
    </DataCard>
  )
}
