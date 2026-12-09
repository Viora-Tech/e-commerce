'use client'

import type { GatewayRateId } from '@commerce/core/profit'
import { Badge } from '@commerce/ui/shadcn/badge'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import GatewayLogo from '@/components/payments/gateway-logo'
import SettingsCard from '@/components/settings/settings-card'
import { profitCostsContent } from '@/data/profit-costs'
import { useCopy } from '@/hooks/use-copy'
import { BLANK, type FeeCard, hasFixed, type RealFee } from './costs-form'
import type { FeeRateText } from './fee-rate-row'
import FeeTableRow from './fee-table-row'

type GatewayFeeCardProps = {
  card: FeeCard
  /** A gateway id's name (Razorpay, Razorpay UPI QR…). */
  nameOf: (id: string) => string
  /** The card's rates by how the customer paid. */
  table: Record<string, FeeRateText>
  /** Each flat gateway id's "Any other way to pay" rate. */
  flat: Record<string, FeeRateText>
  onRateChange: (rateId: GatewayRateId, value: FeeRateText) => void
  onFlatChange: (gatewayId: string, value: FeeRateText) => void
  /** A fixed fee above zero is saved on this card, so the fixed column shows from the start. */
  savedFixed: boolean
  /** The real average for a row (gateway id or card id, rate id or `other`). */
  realFeeOf: (gateway: string, rateId: string) => RealFee | undefined
  disabled: boolean
  /** Fills the card with Razorpay's standard rates; left out, no button. */
  onStandardRates?: (() => void) | undefined
}

/**
 * One payment gateway's fees, one compact line per way to pay and "Any other way to pay" (the
 * gateway's flat rate) last. The fixed column hides until asked for or a fixed fee is saved.
 */
export default function GatewayFeeCard({
  card,
  nameOf,
  table,
  flat,
  onRateChange,
  onFlatChange,
  savedFixed,
  realFeeOf,
  disabled,
  onStandardRates,
}: GatewayFeeCardProps) {
  // Hooks
  const copy = useCopy(profitCostsContent)
  const [fixedAsked, setFixedAsked] = useState(false)

  // Helpers
  const flatLabel = (id: string) => {
    if (card.rateIds.length === 0) return copy.methods.allPayments
    return id === card.id ? copy.methods.other : copy.methods.otherFor(nameOf(id))
  }

  // Event handlers
  const handleAddFixed = () => setFixedAsked(true)

  // Render logic
  const name = nameOf(card.id)
  const showFixed =
    fixedAsked ||
    savedFixed ||
    Object.values(table).some(hasFixed) ||
    card.flatIds.some((id) => hasFixed(flat[id]))

  return (
    <SettingsCard
      footer={
        onStandardRates ? (
          <Button variant="outline" onClick={onStandardRates} disabled={disabled}>
            {copy.methods.reset}
          </Button>
        ) : undefined
      }
    >
      <div className="flex items-center gap-3 pb-2">
        <GatewayLogo id={card.id} monogram={name.charAt(0)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="flex items-center gap-2 font-medium text-body">
            {name}
            {card.on ? null : <Badge variant="secondary">{copy.methods.off}</Badge>}
          </p>
          <p className="text-caption text-muted-foreground">{copy.methods.cardHelp}</p>
        </div>
      </div>
      <div
        className={
          showFixed
            ? 'grid grid-cols-[1fr_6rem_6rem] gap-3 pb-1 text-caption text-muted-foreground'
            : 'grid grid-cols-[1fr_6rem] gap-3 pb-1 text-caption text-muted-foreground'
        }
      >
        <span>{copy.methods.method}</span>
        <span>{copy.percent}</span>
        {showFixed ? <span>{copy.fixed}</span> : null}
      </div>
      <div className="flex flex-col">
        {card.rateIds.map((rateId) => (
          <FeeTableRow
            key={rateId}
            id={`fee-${card.id}-${rateId}`}
            label={copy.methods.names[rateId] ?? rateId}
            value={table[rateId] ?? BLANK}
            disabled={disabled}
            showFixed={showFixed}
            realFee={realFeeOf(card.id, rateId)}
            onChange={(next) => onRateChange(rateId, next)}
          />
        ))}
        {card.flatIds.map((id) => (
          <FeeTableRow
            key={`flat-${id}`}
            id={`fee-${id}`}
            label={flatLabel(id)}
            value={flat[id] ?? BLANK}
            disabled={disabled}
            showFixed={showFixed}
            realFee={realFeeOf(id, 'other')}
            onChange={(next) => onFlatChange(id, next)}
          />
        ))}
      </div>
      {showFixed ? null : (
        <div>
          <Button
            variant="link"
            size="xs"
            className="px-0"
            onClick={handleAddFixed}
            disabled={disabled}
          >
            {copy.methods.addFixed}
          </Button>
        </div>
      )}
    </SettingsCard>
  )
}
