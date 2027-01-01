'use client'

import type { ReturnPolicy } from '@commerce/core/returns'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { selfServiceContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'

type SelfServiceCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

/**
 * Settings → Returns → Before an order ships: customers cancel or change the address from their
 * order page themselves. Both off until the merchant turns them on (owner, 22 Dec 2026).
 */
export default function SelfServiceCard({ policy, onPatch }: SelfServiceCardProps) {
  // Hooks
  const copy = useCopy(selfServiceContent)

  // Helpers
  const patch = (p: Partial<ReturnPolicy['selfService']>) =>
    onPatch({ selfService: { ...policy.selfService, ...p } })

  // Render logic
  return (
    <DataCard
      title={copy.title}
      subtitle={copy.description}
      id="returns-self-service-card"
      className="h-auto"
      bodyClassName="flex flex-col"
    >
      <SwitchRow
        id="self-service-cancel"
        label={copy.cancel}
        description={copy.cancelHint}
        checked={policy.selfService.cancel}
        onChange={(cancel) => patch({ cancel })}
        weight="semibold"
        divided
      />
      <SwitchRow
        id="self-service-address"
        label={copy.address}
        description={copy.addressHint}
        checked={policy.selfService.changeAddress}
        onChange={(changeAddress) => patch({ changeAddress })}
        weight="semibold"
        divided
      />
    </DataCard>
  )
}
