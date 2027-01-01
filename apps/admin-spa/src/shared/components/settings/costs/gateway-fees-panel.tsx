'use client'

import type { GatewayRateId } from '@commerce/core/profit'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import EmptyState from '@/components/layout/empty-state'
import SettingsCard from '@/components/settings/settings-card'
import { profitCostsContent } from '@/data/profit-costs'
import { useCopy } from '@/hooks/use-copy'
import { type FeeCard, type Form, realFeeOf, savedFixedOf, type View } from './costs-form'
import type { FeeRateText } from './fee-rate-row'
import GatewayFeeCard from './gateway-fee-card'

type GatewayFeesPanelProps = {
  view: View
  form: Form
  cards: FeeCard[]
  nameOf: (id: string) => string
  disabled: boolean
  canManage: boolean
  onRateChange: (gateway: string, rateId: GatewayRateId, value: FeeRateText) => void
  onFlatChange: (gatewayId: string, value: FeeRateText) => void
  onStandardRates: (gateway: string) => void
}

/** "Payment gateway fees": one card per switched-on gateway; switched-off ones on request. */
export default function GatewayFeesPanel({
  view,
  form,
  cards,
  nameOf,
  disabled,
  canManage,
  onRateChange,
  onFlatChange,
  onStandardRates,
}: GatewayFeesPanelProps) {
  // Hooks
  const copy = useCopy(profitCostsContent)
  const [showOthers, setShowOthers] = useState(false)

  // Event handlers
  const handleToggleOthers = () => setShowOthers((s) => !s)

  // Render logic
  const shown = cards.filter((c) => c.on || showOthers)
  const hasOthers = cards.some((c) => !c.on)
  const gstNote = view.gstClaimable ? copy.gst.claimable : copy.gst.notClaimable

  return (
    <div className="flex flex-col gap-4">
      {cards.some((c) => c.on) ? null : (
        <SettingsCard>
          <EmptyState variant="inline" body={copy.gateways.none} />
        </SettingsCard>
      )}
      {shown.map((card) => (
        <GatewayFeeCard
          key={card.id}
          card={card}
          nameOf={nameOf}
          table={form.tables[card.id] ?? {}}
          flat={form.gateways}
          savedFixed={savedFixedOf(view, card)}
          realFeeOf={(gateway, rateId) => realFeeOf(view, gateway, rateId)}
          disabled={disabled}
          onRateChange={(rateId, value) => onRateChange(card.id, rateId, value)}
          onFlatChange={onFlatChange}
          onStandardRates={
            canManage && card.id === 'razorpay' ? () => onStandardRates(card.id) : undefined
          }
        />
      ))}
      {hasOthers ? (
        <div>
          <Button variant="link" size="xs" className="px-0" onClick={handleToggleOthers}>
            {showOthers ? copy.methods.hideOthers : copy.methods.showOthers}
          </Button>
        </div>
      ) : null}
      <p className="text-caption text-muted-foreground">{gstNote}</p>
    </div>
  )
}
