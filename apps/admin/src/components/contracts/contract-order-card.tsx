'use client'

import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { contractPageContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { ContractDetail } from './contract-types'

type ContractOrderCardProps = {
  order: NonNullable<ContractDetail['draftOrder']>
  signed: boolean
}

/** The draft order sent with the contract, and whether it can be placed now. */
export default function ContractOrderCard({ order, signed }: ContractOrderCardProps) {
  // Hooks
  const { order: copy } = useCopy(contractPageContent)

  // Render logic
  const href = order.isDraft ? routes.orders.draft(order.id) : routes.orders.detail(order.id)

  return (
    <DataCard
      title={order.isDraft ? copy.title(order.ref) : copy.placedTitle(order.ref)}
      bodyClassName="flex flex-col items-start gap-3"
    >
      <p className="text-caption text-muted-foreground">
        {order.isDraft ? (signed ? copy.ready : copy.waiting) : copy.placed}
      </p>
      <Button variant="outline" nativeButton={false} render={<Link href={href} />}>
        {order.isDraft ? copy.openDraft : copy.open}
      </Button>
    </DataCard>
  )
}
