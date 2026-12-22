'use client'

import SwitchRow from '@/components/fields/switch-row'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import { useClaimsBlock } from '@/components/returns/use-claims-block'
import { claimGuardContent } from '@/data/claim-guard'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { CustomerDetail } from './customer-detail-types'

type CustomerClaimsCardProps = {
  customer: Pick<CustomerDetail, 'id' | 'claimsBlockedAt' | 'claimsBlockedBy'>
  onChanged: () => void
}

const blockOf = (c: CustomerClaimsCardProps['customer']) =>
  c.claimsBlockedAt ? { at: c.claimsBlockedAt, by: c.claimsBlockedBy } : null

/** "Block from claims": whether the customer can make warranty claims online, and who stopped it. */
export default function CustomerClaimsCard({ customer, onChanged }: CustomerClaimsCardProps) {
  // Hooks
  const { block: copy } = useCopy(claimGuardContent)
  const fmt = useFormat()
  const claims = useClaimsBlock(customer.id, blockOf(customer), onChanged)

  // Render logic
  const block = blockOf(customer)
  return (
    <DataCard title={copy.title}>
      <SwitchRow
        id="customer-claims-allowed"
        label={copy.on}
        description={block ? copy.blockedBy(block.by, fmt.date(block.at)) : copy.hint}
        checked={block === null}
        disabled={claims.busy}
        onChange={(on) => claims.change(!on)}
      />
      <ConfirmDialog {...claims.confirm} />
    </DataCard>
  )
}
