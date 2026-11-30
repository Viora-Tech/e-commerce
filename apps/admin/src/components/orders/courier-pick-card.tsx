'use client'

import DataCard from '@/components/layout/data-card'
import { courierPickCardContent } from '@/data/order-cards'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { cap, type OrderDetail } from './order-detail-types'

type CourierPickCardProps = {
  /** Its shipping snapshot's `courier`: the service a "Calculated by courier" rate was priced on. */
  order: OrderDetail
}

/** The couriers that ship abroad, as their apps are named (`shipglobal` → ShipGlobal). */
const COURIER_NAMES: Record<string, string> = {
  shipglobal: 'ShipGlobal',
  'dhl-express': 'DHL Express',
  fedex: 'FedEx',
}

/**
 * The courier service the shopper picked at checkout from a "Calculated by courier" rate
 * ("ShipGlobal Direct via ShipGlobal"), what the courier quoted and the handling fee. Nothing
 * for an order without one.
 */
export default function CourierPickCard({ order }: CourierPickCardProps) {
  // Hooks
  const copy = useCopy(courierPickCardContent)
  const fmt = useFormat()

  // Early returns
  const pick = order.shipping?.courier
  if (!pick) return null

  // Render logic
  const details = [
    copy.quoted(fmt.money(pick.courierCostPaise)),
    pick.handlingFeePaise > 0 ? copy.handling(fmt.money(pick.handlingFeePaise)) : null,
  ].filter(Boolean)

  return (
    <DataCard title={copy.title}>
      <div className="flex flex-col gap-1 text-body">
        <p className="font-medium text-ink-strong">
          {copy.service(pick.serviceLabel, COURIER_NAMES[pick.appId] ?? cap(pick.appId))}
        </p>
        <p className="text-caption text-muted-foreground">{details.join(' · ')}</p>
        <p className="text-caption text-muted-foreground">{copy.help}</p>
      </div>
    </DataCard>
  )
}
