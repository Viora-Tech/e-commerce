'use client'

import CourierOverviewPage from '@/components/apps/shared/courier-overview-page'
import CourierWebhookCard from '@/components/apps/shared/courier-webhook-card'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import DataCard from '@/components/layout/data-card'
import { shipwayAppContent } from '@/data/shipway'
import { useCopy } from '@/hooks/use-copy'

const PROVIDER_ID = 'shipway'

/**
 * `/apps/shipway`: laid out like Delhivery · Overview (Figma 928:11256). Wallet (typed in: no
 * balance API), booked today, in transit, RTO; the newest Shipway shipments; the connection (live
 * only, no test mode), then how Shipway insures parcels and the tracking webhook address. No
 * Pickup locations card: Shipway collects from the warehouse id picked on the Connect page.
 */
export default function OverviewPage() {
  // Hooks
  const { overview: copy } = useCopy(shipwayAppContent)

  // Helpers
  const connectionRows = (saved: FieldValues | null, tested: boolean) => {
    const c = copy.connection
    const key = saved?.licenseKey?.trim() ?? ''
    const pickup = saved?.warehouseId?.trim() ?? ''
    return [
      { label: c.account, value: saved?.email?.trim() || c.unknown },
      { label: c.licenseKey, value: key ? `${key} · ${tested ? c.works : c.saved}` : c.unknown },
      { label: c.mode, value: c.liveOnly },
      { label: c.tracking, value: saved?.webhookSecret?.trim() ? c.webhookOn : c.polled },
      { label: c.warehouse, value: pickup || c.unknown },
      {
        label: c.returnWarehouse,
        value: saved?.returnWarehouseId?.trim() || (pickup ? c.samePickup : c.unknown),
      },
    ]
  }

  return (
    <CourierOverviewPage
      provider={PROVIDER_ID}
      copy={copy}
      connectionRows={connectionRows}
      sideExtra={
        <>
          <DataCard title={copy.insuranceTitle}>
            <p className="text-body text-muted-foreground">{copy.insuranceBody}</p>
          </DataCard>
          <CourierWebhookCard
            providerId={PROVIDER_ID}
            title={copy.webhookUrlLabel}
            where={copy.webhookWhere}
            help={copy.webhookUrlHelp}
            suffix={`?token=${copy.webhookTokenPlaceholder}`}
          />
        </>
      }
    />
  )
}
