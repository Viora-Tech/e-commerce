'use client'

import type { EmiPlacements } from '@commerce/plugin-emi/offer'
import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import RupeeInput from './rupee-input'

type PlacementsCardProps = {
  enabled: boolean
  onEnabled: (on: boolean) => void
  placements: EmiPlacements
  onPlacements: (next: EmiPlacements) => void
  offersText: string
  onOffersText: (text: string) => void
  minPricePaise: number
  onMinPrice: (paise: number) => void
  /** Under the lowest product price: where each gateway really starts (`ShowsFromList`). */
  minNote?: ReactNode
}

type Place = keyof EmiPlacements

const PLACES: Place[] = ['productPage', 'cart', 'checkout', 'tiles', 'offersLine', 'securedBy']

/** The longest offers line the storefront takes (`EmiWidgetSettingsSchema`). */
const OFFERS_MAX = 120

/**
 * "Where shoppers see it" (Figma frame 3): the master switch, then product page, cart, checkout's
 * payment step, the product tiles' line (off by default), the merchant's own offers line (off,
 * with its text), the "Secured by Razorpay" footer, and the lowest product price with each
 * gateway's own starting price under it (10 Dec 2026).
 */
export default function PlacementsCard({
  enabled,
  onEnabled,
  placements,
  onPlacements,
  offersText,
  onOffersText,
  minPricePaise,
  onMinPrice,
  minNote,
}: PlacementsCardProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const w = copy.where

  return (
    <SettingsCard title={w.title} description={w.help}>
      <SettingsRow label={w.enabled.label} description={w.enabled.help} htmlFor="emi-enabled">
        <Switch id="emi-enabled" checked={enabled} onCheckedChange={onEnabled} />
      </SettingsRow>
      {PLACES.map((place) => (
        <SettingsRow
          key={place}
          label={w[place].label}
          description={w[place].help}
          htmlFor={`emi-place-${place}`}
        >
          <Switch
            id={`emi-place-${place}`}
            checked={placements[place]}
            disabled={!enabled}
            onCheckedChange={(v) => onPlacements({ ...placements, [place]: v })}
          />
          {place === 'offersLine' && placements.offersLine ? (
            <Input
              aria-label={w.offersText}
              placeholder={w.offersPlaceholder}
              maxLength={OFFERS_MAX}
              value={offersText}
              onChange={(e) => onOffersText(e.target.value)}
            />
          ) : null}
        </SettingsRow>
      ))}
      <SettingsRow label={w.minPrice.label} description={w.minPrice.help} htmlFor="emi-min-price">
        <RupeeInput id="emi-min-price" valuePaise={minPricePaise} onChange={onMinPrice} />
        {minNote}
      </SettingsRow>
    </SettingsCard>
  )
}
