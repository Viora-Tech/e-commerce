'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import OrderPageFrame from '@/components/orders/order-page-frame'
import LoadFailed from '@/components/states/load-failed'
import { returnsContent } from '@/data/returns'
import { createClaimContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import ClaimCustomerCard from './claim-customer-card'
import ClaimForm from './claim-form'
import ClaimOrderCard from './claim-order-card'

type CreateClaimPageProps = {
  /** Opened from a unit's page: its order, product and serial are filled in. */
  start?: { orderId: string; variantId: string | null; serial: string } | null
}

/** Orders → Returns → Create claim: staff open a warranty claim for a customer who asked. */
export default function CreateClaimPage({ start = null }: CreateClaimPageProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const { title: back } = useCopy(returnsContent)
  const [orderId, setOrderId] = useState<string | null>(start?.orderId ?? null)
  const { data, failed, loading, retry } = useLoad(
    () => (orderId ? api.aftercare.getClaimOrder({ orderId }) : Promise.resolve(null)),
    [orderId],
  )

  // The server refuses a claim while they are off; this says so before anyone fills the form.
  const { data: taken } = useLoad(() => api.aftercare.summary())

  // Render logic
  const off = taken !== null && taken !== undefined && !taken.warranty
  const picked = orderId && data?.order.id === orderId ? data : null

  return (
    <OrderPageFrame
      header={
        <PageHeader
          title={copy.title}
          subtitle={copy.subtitle}
          back={{ label: back, href: routes.orders.returns() }}
        />
      }
      main={
        off ? (
          <DataCard title={copy.off} className="h-auto" bodyClassName="flex flex-col gap-4">
            <p className="text-muted-foreground">{copy.offBody}</p>
            <Button
              variant="outline"
              className="self-start"
              nativeButton={false}
              render={<Link href={routes.settings.returns()} />}
            >
              {copy.openRules}
            </Button>
          </DataCard>
        ) : (
          <>
            {orderId && loading ? (
              <Skeleton className="h-32 w-full rounded-xl" />
            ) : orderId && failed ? (
              <LoadFailed failed={failed} onRetry={retry} />
            ) : (
              <ClaimOrderCard picked={picked} onPick={setOrderId} />
            )}
            {picked ? (
              <ClaimForm
                key={picked.order.id}
                picked={picked}
                start={start?.orderId === picked.order.id ? start : null}
              />
            ) : null}
          </>
        )
      }
      side={picked ? <ClaimCustomerCard order={picked.order} /> : null}
    />
  )
}
