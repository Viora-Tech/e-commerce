import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import Link from '@/components/layout/link'
import { exchangeDetailContent } from '@/data/aftercare'
import { orderDetailContent } from '@/data/order-detail'
import { returnDetailContent, returnsContent } from '@/data/returns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { AftercareCardProps } from './aftercare-types'

/** The order and the customer behind an exchange or a claim, with where the parcel is picked up. */
export default function AftercarePeopleCards({
  detail: r,
  more,
}: Omit<AftercareCardProps, 'onChanged'>) {
  // Hooks
  const copy = useCopy(returnDetailContent)
  const { customer: words } = useCopy(exchangeDetailContent)
  const { customer: field } = useCopy(orderDetailContent)
  const { guest } = useCopy(returnsContent)
  const fmt = useFormat()

  // Render logic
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
      <DataCard title={copy.customer}>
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
    </>
  )
}
