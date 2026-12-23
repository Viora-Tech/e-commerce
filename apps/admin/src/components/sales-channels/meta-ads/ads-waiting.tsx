'use client'

import { Clock, Megaphone } from '@commerce/ui/icons'
import { Alert, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import StatStrip from '@/components/layout/stat-strip'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { rangeFor } from '@/lib/home-range'
import { routes } from '@/lib/routes'

type AdsWaitingProps = { askedOn: string | null }

/**
 * Figma 1428:26706: Meta has not allowed `ads_read` yet. Orders and sales from ad clicks still
 * show (our own click tracking); spend and return per ₹1 wait for Meta.
 */
export default function AdsWaiting({ askedOn }: AdsWaitingProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()
  const { data } = useLoad(() => {
    const r = rangeFor('30d')
    return api.metaAds.report({ from: r.from, to: r.to })
  })

  // Render logic
  const w = copy.waiting
  const asked = askedOn ? w.asked(f.date(`${askedOn}T00:00:00+05:30`)) : w.askedNone

  return (
    <>
      <PageHeader title={copy.title} summary={copy.summaryIntro} />
      <Alert tone="warning">
        <Clock />
        <AlertTitle>
          {w.banner} <span className="font-normal text-muted-foreground">{asked}</span>
        </AlertTitle>
      </Alert>
      <StatStrip
        loading={!data}
        placeholders={4}
        tiles={
          data
            ? [
                {
                  id: 'orders',
                  label: w.ordersTile,
                  value: f.number(data.totals.orders + data.totals.pendingOrders),
                  note: w.ordersNote,
                },
                {
                  id: 'sales',
                  label: w.salesTile,
                  value: f.moneyWhole(data.totals.salesPaise),
                  note: w.salesNote,
                },
                { id: 'spend', label: copy.tiles.spend, value: copy.none, note: w.after },
                { id: 'per-rupee', label: copy.tiles.perRupee, value: copy.none, note: w.after },
              ]
            : []
        }
      />
      <EmptyState
        variant="page"
        icon={Megaphone}
        heading={w.emptyTitle}
        body={w.emptyBody}
        action={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.orders.list()} />}
          >
            {w.seeOrders}
          </Button>
        }
      />
    </>
  )
}
