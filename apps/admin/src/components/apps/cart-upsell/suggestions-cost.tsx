'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { SuggestionsEstimate } from './suggestions-types'

type SuggestionsCostProps = {
  estimate: SuggestionsEstimate
  /** Something was picked before: an outline button, and no "try a few first". */
  again: boolean
  busy: boolean
  onStart: () => void
  onTry: () => void
}

/** Products to read, credits it takes and credits left, then the buttons the credits allow. */
export default function SuggestionsCost({
  estimate,
  again,
  busy,
  onStart,
  onTry,
}: SuggestionsCostProps) {
  // Hooks
  const { pick: copy } = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()

  // Render logic
  const { all, allAgain, kept, creditsLeft } = estimate
  // Everything is approved already: the numbers and the question are about picking again.
  const main = all.products === 0 ? allAgain : all
  const canTry = !again && estimate.try.fits && estimate.try.products < main.products
  const facts = [
    { value: f.number(main.products), label: copy.toRead(main.products) },
    { value: copy.about(f.number(main.credits)), label: copy.once },
    { value: creditsLeft === null ? copy.noLimit : f.number(creditsLeft), label: copy.left },
  ]
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-4">
        {facts.map((fact) => (
          <div key={fact.label} className="flex min-w-0 flex-col-reverse justify-end gap-0.5">
            <dt className="text-caption text-muted-foreground">{fact.label}</dt>
            <dd className="text-xl font-semibold text-ink-strong tabular-nums">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {main.fits ? null : (
        <p role="status" className="text-body text-foreground">
          {copy.tooFew(f.number(main.credits), f.number(creditsLeft ?? 0))}{' '}
          {canTry ? copy.tooFewTry : null}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {main.fits ? (
          <Button variant={again ? 'outline' : 'default'} disabled={busy} onClick={onStart}>
            {kept > 0 ? copy.again : copy.start}
          </Button>
        ) : (
          <Button
            variant={again ? 'outline' : 'default'}
            nativeButton={false}
            render={<Link href={routes.settings.ai()} />}
          >
            {copy.buy}
          </Button>
        )}
        {canTry ? (
          <Button variant="outline" disabled={busy} onClick={onTry}>
            {copy.tryFirst(estimate.try.products)}
          </Button>
        ) : null}
      </div>
      {estimate.measured ? (
        <p className="text-caption text-muted-foreground">{copy.measured}</p>
      ) : null}
    </div>
  )
}
