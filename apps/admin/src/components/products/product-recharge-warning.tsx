'use client'

import { TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { courierRechargesContent } from '@/data/courier-recharges'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

type ProductRechargeWarningProps = {
  productId: string
}

/** Parcels named in the warning; the rest are on Weight disputes. */
const SHOWN = 3

/**
 * A saved product's warning when couriers keep charging its parcels at a higher weight (two or
 * more in 60 days, `shipments.productRecharges`): how many, the extra ₹, the newest parcels
 * (each linked to its order) and Weight disputes. Nothing while it loads, fails or is fine.
 */
export default function ProductRechargeWarning({ productId }: ProductRechargeWarningProps) {
  // Hooks
  const copy = useCopy(courierRechargesContent)
  const fmt = useFormat()
  const { data } = useLoad(() => api.shipments.productRecharges({ productId }), [productId])

  // Helpers
  const weight = (grams: number | null) => (grams ? copy.kg(grams) : copy.disputes.unknown)

  // Early returns
  if (!data?.warn) return null

  // Render logic
  const p = copy.product

  return (
    <Alert
      tone="warning"
      role="status"
      action={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.orders.shipmentWeightDisputes()} />}
        >
          {p.view}
        </Button>
      }
    >
      <TriangleAlert aria-hidden />
      <AlertTitle className="text-body">{p.title}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1 text-caption">
        <span>{p.body(data.items.length, data.days, fmt.money(data.extraPaise))}</span>
        <span className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
          {data.items.slice(0, SHOWN).map((r) => (
            <Link
              key={r.id}
              href={routes.orders.detail(r.orderId)}
              className="underline underline-offset-2"
            >
              {p.parcel(r.orderNumber, weight(r.weightGrams), weight(r.chargedWeightGrams))}
            </Link>
          ))}
        </span>
      </AlertDescription>
    </Alert>
  )
}
