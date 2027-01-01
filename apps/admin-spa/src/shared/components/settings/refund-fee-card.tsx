'use client'

import type { ReturnPolicy } from '@commerce/core/returns'
import DataCard from '@/components/layout/data-card'
import { refundFeeContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import WholeNumberField from './whole-number-field'

type RefundFeeCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

const RUPEE = 100

/** Settings → Returns → Refund fee: kept from refunds only (flat on COD, a percent on prepaid). */
export default function RefundFeeCard({ policy, onPatch }: RefundFeeCardProps) {
  // Hooks
  const copy = useCopy(refundFeeContent)

  // Helpers
  const patch = (p: Partial<ReturnPolicy['refundFee']>) =>
    onPatch({ refundFee: { ...policy.refundFee, ...p } })

  return (
    <DataCard
      title={copy.title}
      subtitle={copy.description}
      id="returns-refund-fee-card"
      className="h-auto"
      bodyClassName="grid items-start gap-4 sm:grid-cols-2"
    >
      <WholeNumberField
        id="refund-fee-cod"
        label={copy.cod}
        value={Math.round(policy.refundFee.codPaise / RUPEE)}
        min={0}
        max={100_000}
        hint={copy.codHint}
        onChange={(rupees) => patch({ codPaise: rupees * RUPEE })}
      />
      <WholeNumberField
        id="refund-fee-prepaid"
        label={copy.prepaid}
        value={Math.round(policy.refundFee.prepaidPercent)}
        min={0}
        max={100}
        hint={copy.prepaidHint}
        onChange={(prepaidPercent) => patch({ prepaidPercent })}
      />
    </DataCard>
  )
}
