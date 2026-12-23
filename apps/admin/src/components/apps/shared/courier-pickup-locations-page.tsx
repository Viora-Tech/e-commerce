'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import { CELL, HEAD } from '@/components/apps/gst-invoices/table-classes'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import TableEmptyRow from '@/components/table/table-empty-row'
import TableSkeletonRows from '@/components/table/table-skeleton-rows'
import { appsContent } from '@/data/apps'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import type { CourierPickupLocationsCopy } from './courier-overview-copy'
import { pickupWhen } from './courier-pickup-when'
import TableFailedRow from './table-failed-row'

type CourierPickupLocationsPageProps = {
  /** The courier id ("delhivery"). */
  provider: string
  copy: CourierPickupLocationsCopy
  /** The "Default" chip on the account's own place. */
  defaultLabel: string
}

/**
 * `/apps/<courier>/pickup-locations` (Delhivery, RapidShyp): where the courier collects this
 * store's parcels. The account's own pickup location (Connect page) and every location with
 * courier pickup on (Settings › Locations), with the name sent to the courier and the next
 * pickup booked there.
 */
export default function CourierPickupLocationsPage({
  provider,
  copy,
  defaultLabel,
}: CourierPickupLocationsPageProps) {
  // Hooks
  const apps = useCopy(appsContent)
  const format = useFormat()
  const {
    data: places,
    failed,
    retry,
  } = useLoad(() => api.shipments.courierPickupPlaces({ provider }))

  // Render logic
  const c = copy.columns

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle}
        actions={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.settings.locations()} />}
          >
            {copy.manage}
          </Button>
        }
      />
      <Card gap="none" inset="y-none" className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={HEAD}>{c.place}</TableHead>
              <TableHead className={HEAD}>{c.registered}</TableHead>
              <TableHead className={HEAD}>{c.address}</TableHead>
              <TableHead className={HEAD}>{c.next}</TableHead>
              <TableHead className={HEAD} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {failed ? (
              <TableFailedRow
                colSpan={5}
                heading={apps.couldNotLoad.pickupLocations}
                onRetry={retry}
              />
            ) : places === null ? (
              <TableSkeletonRows columns={5} rows={2} cellClassName={CELL} label={copy.title} />
            ) : places.length === 0 ? (
              <TableEmptyRow colSpan={5} message={copy.empty} />
            ) : null}
            {(places ?? []).map((p) => (
              <TableRow key={p.locationId ?? 'own'}>
                <TableCell className={CELL}>
                  <span className="flex items-center gap-2">
                    <span className="text-ink-strong">{p.label}</span>
                    {p.isDefault ? <StatusChip>{defaultLabel}</StatusChip> : null}
                  </span>
                </TableCell>
                <TableCell className={`${CELL} font-mono text-caption`}>{p.pickupName}</TableCell>
                <TableCell className={`${CELL} tabular-nums`}>
                  {[p.city, p.pincode].filter(Boolean).join(' ')}
                </TableCell>
                <TableCell className={CELL}>
                  {p.nextPickup ? (
                    copy.next(
                      pickupWhen(format, p.nextPickup.date, p.nextPickup.timeFrom),
                      p.nextPickup.parcels,
                    )
                  ) : (
                    <span className="text-muted-foreground">{copy.none}</span>
                  )}
                </TableCell>
                <TableCell className={`${CELL} text-right`}>
                  <Button
                    variant="ghost"
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link
                        href={
                          p.locationId
                            ? routes.settings.location(p.locationId)
                            : routes.apps.connect(provider)
                        }
                      />
                    }
                  >
                    {p.locationId ? copy.manage : copy.changeDefault}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}
