'use client'

import { Pencil } from '@commerce/ui/icons'
import { useState } from 'react'
import CopyButton from '@/components/fields/copy-button'
import DataCard from '@/components/layout/data-card'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { phoneForDisplay } from '@/lib/phone-display'
import EditOrderContactDialog from './edit-order-contact-dialog'
import { addressLines, orderPhone, recipientName } from './order-address'
import type { OrderDetail } from './order-detail-types'

type ShippingAddressCardProps = {
  order: OrderDetail
}

/**
 * Where the order goes, as on a parcel: name, address lines, phone; the billing address (or
 * "Same as shipping address") under its own small title (Figma "Order page · Right column
 * review", change 6). The copy button takes the whole address; ⋯ edits it.
 */
export default function ShippingAddressCard({ order }: ShippingAddressCardProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const router = useRouter()
  const [editing, setEditing] = useState(false)

  // Render logic
  const c = copy.customer
  const a = order.shippingAddress
  const phone = orderPhone(order)
  const lines = a
    ? [recipientName(order), ...addressLines(a), phone ? phoneForDisplay(phone) : null].filter(
        (l): l is string => Boolean(l?.trim()),
      )
    : []
  const bill = order.billingAddress
  const billingLines = bill
    ? [bill.name, ...addressLines(bill), bill.phone].filter((l): l is string => Boolean(l?.trim()))
    : []

  return (
    <DataCard
      title={c.address}
      action={a ? <CopyButton value={lines.join('\n')} what={c.address} visible /> : null}
      menu={[{ label: c.editAddress, icon: Pencil, onSelect: () => setEditing(true) }]}
    >
      <div className="flex flex-col gap-4 text-body">
        {a ? (
          <p className="min-w-0 break-words">
            {lines.map((l) => (
              <span key={l} className="block">
                {l}
              </span>
            ))}
          </p>
        ) : (
          <p className="text-muted-foreground">{c.noAddress}</p>
        )}
        {bill || a ? (
          <div className="flex flex-col gap-1">
            <h3 className="font-medium text-ink-strong">{c.billingAddress}</h3>
            {bill ? (
              <p className="min-w-0 break-words">
                {billingLines.map((l) => (
                  <span key={l} className="block">
                    {l}
                  </span>
                ))}
              </p>
            ) : (
              <p className="text-muted-foreground">{c.billingSameShort}</p>
            )}
          </div>
        ) : null}
      </div>

      {editing ? (
        <EditOrderContactDialog
          order={order}
          open
          onClose={() => setEditing(false)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </DataCard>
  )
}
