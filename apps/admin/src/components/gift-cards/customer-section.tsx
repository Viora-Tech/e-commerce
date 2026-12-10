'use client'

import { X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import CustomerPicker, { type PickedCustomer } from '@/components/customers/customer-picker'
import Link from '@/components/layout/link'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import SideSection from './side-section'

type CustomerSectionProps = {
  card: {
    id: string
    customerId: string | null
    customerName: string | null
    customerEmail: string | null
  }
  onChanged: () => Promise<void>
}

/** The card page's Customer: the linked customer with a remove ✕, or a search to link one. */
export default function CustomerSection({ card, onChanged }: CustomerSectionProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent)
  const [busy, setBusy] = useState(false)

  // Helpers
  const save = async (customerId: string | null) => {
    setBusy(true)
    try {
      await api.giftCards.update({ id: card.id, customerId })
      toast.success(copy.customer.saved)
      await onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handlePick = (c: PickedCustomer | null) => {
    if (c) void save(c.id)
  }

  return (
    <SideSection title={copy.customer.heading}>
      {card.customerId ? (
        <div className="flex items-start justify-between gap-2">
          <span className="flex min-w-0 flex-col">
            <Link
              href={routes.customers.detail(card.customerId)}
              className="truncate text-body text-link hover:underline"
            >
              {card.customerName || card.customerEmail}
            </Link>
            {card.customerName && card.customerEmail ? (
              <span className="truncate text-caption text-muted-foreground">
                {card.customerEmail}
              </span>
            ) : null}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.customer.remove}
            disabled={busy}
            onClick={() => void save(null)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <CustomerPicker mode="dropdown" value={null} onChange={handlePick} />
      )}
    </SideSection>
  )
}
