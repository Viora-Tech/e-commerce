'use client'

import type { GatewayRateId } from '@commerce/core/profit'
import { Button } from '@commerce/ui/shadcn/button'
import GatewayLogo from '@/components/payments/gateway-logo'
import SettingsCard from '@/components/settings/settings-card'
import { profitCostsContent } from '@/data/profit-costs'
import { useCopy } from '@/hooks/use-copy'
import FeeRateRow, { type FeeRateText } from './fee-rate-row'

type GatewayFeeCardProps = {
  /** The gateway id (razorpay, cashfree, phonepe, snapmint). */
  id: string
  name: string
  /** The rows this gateway's card shows, in order (FEE_TABLE_GATEWAYS). */
  rateIds: readonly GatewayRateId[]
  value: Record<string, FeeRateText>
  onChange: (rateId: GatewayRateId, value: FeeRateText) => void
  disabled: boolean
  /** Fills the card with Razorpay's standard rates; left out, no button. */
  onStandardRates?: (() => void) | undefined
}

const BLANK: FeeRateText = { percent: '', fixed: '' }

/** One payment gateway's fee rates by how the customer paid, under its name and logo. */
export default function GatewayFeeCard({
  id,
  name,
  rateIds,
  value,
  onChange,
  disabled,
  onStandardRates,
}: GatewayFeeCardProps) {
  // Hooks
  const copy = useCopy(profitCostsContent)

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
        <GatewayLogo id={id} monogram={name.charAt(0)} />
        <div className="flex flex-col">
          <p className="font-medium text-body">{name}</p>
          <p className="text-caption text-muted-foreground">{copy.methods.cardHelp}</p>
        </div>
      </div>
      {rateIds.map((rateId) => (
        <FeeRateRow
          key={rateId}
          id={`fee-${id}-${rateId}`}
          label={copy.methods.names[rateId] ?? rateId}
          value={value[rateId] ?? BLANK}
          disabled={disabled}
          onChange={(next) => onChange(rateId, next)}
        />
      ))}
    </SettingsCard>
  )
}
