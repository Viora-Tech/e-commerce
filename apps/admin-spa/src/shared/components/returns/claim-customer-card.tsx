import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { exchangeDetailContent } from '@/data/aftercare'
import { orderDetailContent } from '@/data/order-detail'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import type { ClaimOrder } from './claim-types'

type ClaimCustomerCardProps = { order: ClaimOrder['order'] }

/** Who the claim is for and where the item is picked up. */
export default function ClaimCustomerCard({ order: o }: ClaimCustomerCardProps) {
  // Hooks
  const { customer: title } = useCopy(returnDetailContent)
  const { customer: words } = useCopy(exchangeDetailContent)
  const { customer: field } = useCopy(orderDetailContent)

  return (
    <DataCard title={title}>
      <KeyValueList
        rows={[
          { label: field.name, value: o.name, copy: true, hidden: !o.name },
          { label: field.email, value: o.email, copy: true, hidden: !o.email },
          { label: field.phone, value: o.phone, copy: true, hidden: !o.phone },
          {
            label: words.pickup,
            value: [o.line1, o.line2].filter(Boolean).join(', '),
            copy: true,
            hidden: !o.line1,
          },
          { label: words.city, value: `${o.city} ${o.pincode}`, copy: true, hidden: !o.city },
        ]}
      />
    </DataCard>
  )
}
