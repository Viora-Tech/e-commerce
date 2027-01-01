'use client'

import { Upload } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import CourierBillImportDialog from '@/components/shipments/courier-bill-import-dialog'
import { courierRechargesContent } from '@/data/courier-recharges'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type CourierBillCardProps = {
  /** The courier app's id ("delhivery"): the import is for its shipments only. */
  provider: string
  /** The card's line for this courier; Delhivery's wallet-export line when left out. */
  body?: string | undefined
}

/**
 * A courier app's "Courier bill" card: import the courier's wallet or billing export so its
 * re-weigh charges reach profit, and a link to Weight disputes.
 */
export default function CourierBillCard({ provider, body }: CourierBillCardProps) {
  // Hooks
  const copy = useCopy(courierRechargesContent)
  const [open, setOpen] = useState(false)

  return (
    <DataCard
      title={copy.import.cardTitle}
      footer={
        <>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.orders.shipmentWeightDisputes()} />}
          >
            {copy.product.view}
          </Button>
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Upload aria-hidden="true" />
            {copy.import.button}
          </Button>
        </>
      }
    >
      <p className="text-body text-muted-foreground">{body ?? copy.import.cardBody}</p>
      <CourierBillImportDialog
        open={open}
        onOpenChange={setOpen}
        couriers={[{ id: provider, label: provider }]}
      />
    </DataCard>
  )
}
