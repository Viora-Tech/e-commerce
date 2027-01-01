'use client'

import SwitchRow from '@/components/fields/switch-row'
import { lowestPriceContent } from '@/data/lowest-price'
import { useCopy } from '@/hooks/use-copy'
import PreferencesSection from './preferences-section'

type LowestPriceCardProps = {
  checked: boolean
  onChange: (on: boolean) => void
}

/**
 * Online store › Preferences › Sale prices: the switch for "Lowest price in the last 30 days"
 * under a sale price on the product page (`pricing.lowestPrice30Days`, off by default).
 */
export default function LowestPriceCard({ checked, onChange }: LowestPriceCardProps) {
  // Hooks
  const copy = useCopy(lowestPriceContent)

  return (
    <PreferencesSection title={copy.heading} description={copy.body}>
      <SwitchRow
        id="pricing-lowest-30-days"
        label={copy.toggle}
        description={copy.toggleHelp}
        checked={checked}
        onChange={onChange}
        weight="semibold"
      >
        <p className="text-caption text-muted-foreground">{copy.historyNote}</p>
      </SwitchRow>
    </PreferencesSection>
  )
}
