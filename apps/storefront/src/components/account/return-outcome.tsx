'use client'

import type { ReturnPreference } from '@commerce/core/returns'
import CheckoutSelect from '@/components/checkout/checkout-select'
import { returnsContent } from '@/data/returns'
import ChoiceRow from './choice-row'
import ClaimSection from './claim-section'
import type { ReturnFormLine } from './return-form'

type ReturnOutcomeProps = {
  /** The card's id: "Send return request" scrolls to it when no swap is picked. */
  id: string
  /** The lines the shopper ticked. */
  lines: ReturnFormLine[]
  preference: ReturnPreference
  /** Picked replacement variant per order line. */
  swaps: Record<string, string>
  disabled: boolean
  /** "Pick what you want instead", after Send with an exchange and no swap. */
  error: string | null
  onPreference: (p: ReturnPreference) => void
  onSwap: (lineId: string, variantId: string) => void
}

const copy = returnsContent.form

const PREFERENCES: ReturnPreference[] = ['refund', 'exchange', 'store_credit']

/** "What would you like?": money back, store credit, or another variant of each item. */
export default function ReturnOutcome({
  id,
  lines,
  preference,
  swaps,
  disabled,
  error,
  onPreference,
  onSwap,
}: ReturnOutcomeProps) {
  // Render logic
  const swappable = lines.some((l) => l.swaps.length > 0)
  const options = PREFERENCES.filter((p) => p !== 'exchange' || swappable)

  return (
    <ClaimSection id={id} title={copy.outcomeHeading} group error={error}>
      <div className="flex flex-col">
        {options.map((p) => (
          <ChoiceRow
            key={p}
            name="outcome"
            label={copy.outcomes[p]}
            checked={preference === p}
            disabled={disabled}
            onPick={() => onPreference(p)}
          />
        ))}
      </div>
      {preference === 'exchange' ? (
        <ul className="flex flex-col gap-4">
          {lines.map((l) => (
            <li key={l.id} className="flex flex-col gap-2">
              <span className="text-[0.9375rem] font-medium leading-5">
                {l.title}
                {l.variantTitle ? ` (${l.variantTitle})` : ''}
              </span>
              {l.swaps.length > 0 ? (
                <CheckoutSelect
                  id={`return-swap-${l.id}`}
                  label={copy.swapFor}
                  value={swaps[l.id] ?? ''}
                  options={[
                    ['', copy.swapPick],
                    ...l.swaps.map((s) => [s.variantId, s.title] as const),
                  ]}
                  onChange={(v) => onSwap(l.id, v)}
                />
              ) : (
                <span className="text-[0.8125rem] text-ck-muted">{copy.noSwaps}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </ClaimSection>
  )
}
