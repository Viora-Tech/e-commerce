'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import Link from '@/components/layout/link'
import { exchangeDetailContent } from '@/data/aftercare'
import { claimGuardContent } from '@/data/claim-guard'
import { orderDetailContent } from '@/data/order-detail'
import { returnDetailContent, returnsContent } from '@/data/returns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { AftercareCardProps } from './aftercare-types'
import ClaimRiskChip from './claim-risk-chip'
import { useClaimsBlock } from './use-claims-block'

/** The order and the customer behind an exchange or a claim, with where the parcel is picked up. */
export default function AftercarePeopleCards({
  detail: r,
  more,
  onChanged,
}: Omit<AftercareCardProps, 'onChanged'> & { onChanged?: () => void }) {
  // Hooks
  const copy = useCopy(returnDetailContent)
  const { customer: words } = useCopy(exchangeDetailContent)
  const { customer: field } = useCopy(orderDetailContent)
  const { guest } = useCopy(returnsContent)
  const fmt = useFormat()
  const { block: blockCopy } = useCopy(claimGuardContent)
  // A claim's customer: "Block from claims" in the card's menu (exchanges have no `guard`).
  const claimsBlock = useClaimsBlock(more.guard?.customerId, more.guard?.block ?? null, () =>
    onChanged?.(),
  )

  // Render logic
  const guard = more.guard
  const o = r.order
  const a = o.address

  return (
    <>
      <DataCard
        title={copy.order}
        action={
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.orders.detail(o.id)} />}
          >
            <ExternalLink aria-hidden="true" />
            {copy.openOrder}
          </Button>
        }
      >
        <p className="text-body text-foreground">{copy.forOrder(o.number)}</p>
        <p className="text-caption text-muted-foreground">
          {copy.orderTotal(fmt.money(o.totalPaise))}
        </p>
        {more.order ? (
          <p className="text-caption text-muted-foreground">
            {words.placedOn(fmt.date(more.order.placedAt))}
          </p>
        ) : null}
      </DataCard>
      <DataCard
        title={copy.customer}
        menu={guard ? claimsBlock.items : undefined}
        bodyClassName="flex flex-col gap-3"
      >
        {guard?.block ? (
          <p className="rounded-lg bg-danger-soft px-3 py-2 text-danger">
            {blockCopy.blockedBy(guard.block.by, fmt.date(guard.block.at))}
          </p>
        ) : null}
        <ClaimRiskChip risk={guard?.risk} withCounts />
        <KeyValueList
          rows={[
            { label: field.name, value: o.customerName ?? a?.name ?? o.email ?? guest, copy: true },
            { label: field.email, value: o.email, copy: true, hidden: !o.email },
            { label: field.phone, value: o.phone, copy: true, hidden: !o.phone },
            {
              label: words.pickup,
              value: [a?.line1, a?.line2].filter(Boolean).join(', '),
              copy: true,
              hidden: !a,
            },
            { label: words.city, value: `${a?.city} ${a?.pincode}`, copy: true, hidden: !a },
          ]}
        />
      </DataCard>
      {guard ? <ConfirmDialog {...claimsBlock.confirm} /> : null}
    </>
  )
}
