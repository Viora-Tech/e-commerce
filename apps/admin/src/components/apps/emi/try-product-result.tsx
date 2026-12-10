'use client'

import { EmiOffersBlock } from '@commerce/blocks'
import type { EmiProviderVerdict } from '@commerce/plugin-emi/explain'
import StatusChip from '@/components/layout/status-chip'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { formatPaise, formatPaiseWhole } from '@/lib/money'
import EmiPreviewFrame from './emi-preview-frame'

export type EmiTryResult = Awaited<ReturnType<typeof api.emi.tryVariant>>

type TryProductResultProps = {
  result: EmiTryResult
}

/** Shows is good news, a provider left off on purpose is quiet, anything else needs a look. */
const TONE: Record<EmiProviderVerdict['state'], 'success' | 'neutral' | 'attention'> = {
  shows: 'success',
  'not-ticked': 'neutral',
  'not-connected': 'attention',
  'emi-off-at-checkout': 'attention',
  'below-min': 'attention',
  'no-plan': 'attention',
}

/**
 * Try a product's answer: the storefront's own EMI widget for the product's price when it shows
 * one, or the page-wide reason it shows none; then each gateway's own answer (shows from ₹X a
 * month, turned off, not connected, EMI off at checkout, below its lowest order amount).
 */
export default function TryProductResult({ result }: TryProductResultProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Helpers
  const stateText = (v: EmiProviderVerdict): string => {
    const t = copy.tryProduct
    switch (v.state) {
      case 'shows':
        // Whole rupees, as the storefront banner rounds them (₹225, not ₹224.92).
        return t.state.shows(formatPaiseWhole(v.monthlyPaise))
      case 'below-min':
        return t.state['below-min'](formatPaise(v.minPaise))
      default:
        return t.state[v.state]
    }
  }
  const blockedText = (): string | null => {
    const t = copy.tryProduct
    if (result.blocked === 'below-lowest') {
      return t.blocked['below-lowest'](formatPaise(result.lowestPaise))
    }
    return result.blocked ? t.blocked[result.blocked] : null
  }

  // Render logic
  const t = copy.tryProduct
  const title =
    result.variantTitle && result.variantTitle !== 'Default'
      ? `${result.title} / ${result.variantTitle}`
      : result.title
  const price = formatPaise(result.pricePaise)
  const blocked = blockedText()
  /* No price yet (₹0): nothing can show, so the gateways' "below lowest order amount" rows would
     only repeat that; the one message says it all. */
  const noPrice = result.pricePaise <= 0

  return (
    <div className="flex flex-col gap-4">
      {result.offer ? (
        <div className="flex flex-col gap-2">
          <p className="text-caption text-muted-foreground">{t.shows}</p>
          <EmiPreviewFrame title={title} price={price}>
            <EmiOffersBlock context={result.offer} title={title} />
          </EmiPreviewFrame>
          <p className="text-caption text-muted-foreground">{t.estimate}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1 rounded-lg bg-muted px-3 py-2">
          <p className="text-body font-medium text-ink-strong">{t.showsNone}</p>
          {noPrice ? (
            <p className="text-caption text-muted-foreground">{t.blocked['no-price']}</p>
          ) : blocked ? (
            <p className="text-caption text-muted-foreground">{blocked}</p>
          ) : null}
        </div>
      )}
      {noPrice ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-caption font-medium text-muted-foreground">{t.providers}</span>
          <ul className="flex flex-col divide-y divide-hairline rounded-lg border border-line">
            {result.providers.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-body text-ink-strong">{copy[v.id].name}</span>
                <StatusChip tone={TONE[v.state]}>{stateText(v)}</StatusChip>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
