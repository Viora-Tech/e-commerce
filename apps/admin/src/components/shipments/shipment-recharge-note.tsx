'use client'

import { TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import Link from '@/components/layout/link'
import { courierRechargesContent } from '@/data/courier-recharges'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type ShipmentRechargeNoteProps = {
  shipment: {
    weightGrams: number | null
    chargedWeightGrams: number | null
    bookedChargePaise: number | null
    billedChargePaise: number | null
    billedAt: Date | string | null
    billedZone: string | null
    billedMode: string | null
    billedSource: string | null
    recharge: { extraPaise: number; weightUpGrams: number; recharged: boolean }
  }
}

/**
 * On a booked parcel's details (order page, Shipments drawer): "Courier charged 4.06 kg, you
 * sent 1.47 kg · +₹506.51" with when it charged, once the courier's bill (its API, or the
 * imported wallet export) charged more than booked or at a higher weight. Nothing otherwise.
 */
export default function ShipmentRechargeNote({ shipment: s }: ShipmentRechargeNoteProps) {
  // Hooks
  const { note: copy } = useCopy(courierRechargesContent)
  const fmt = useFormat()

  // Early returns
  if (!s.recharge.recharged) return null

  // Render logic
  const weight =
    s.chargedWeightGrams && s.weightGrams
      ? copy.weight(s.chargedWeightGrams, s.weightGrams)
      : s.chargedWeightGrams
        ? copy.chargedOnly(s.chargedWeightGrams)
        : null
  const headline = [
    weight,
    s.recharge.extraPaise > 0 ? copy.extra(fmt.money(s.recharge.extraPaise)) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const facts = [
    s.bookedChargePaise != null && s.billedChargePaise != null
      ? copy.billed(fmt.money(s.bookedChargePaise), fmt.money(s.billedChargePaise))
      : null,
    s.billedAt ? copy.when(fmt.dateTime(s.billedAt)) : null,
    copy.zoneMode(s.billedZone, s.billedMode) || null,
    s.billedSource ? (copy.source[s.billedSource] ?? null) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Alert tone="warning">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle className="tabular-nums">{headline || copy.title}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        {facts ? <span className="tabular-nums">{facts}</span> : null}
        <span>
          {copy.dispute}{' '}
          <Link
            href={routes.orders.shipmentWeightDisputes()}
            className="font-medium underline underline-offset-2"
          >
            {copy.disputes}
          </Link>
        </span>
      </AlertDescription>
    </Alert>
  )
}
