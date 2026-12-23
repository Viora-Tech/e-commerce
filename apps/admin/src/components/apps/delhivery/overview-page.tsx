'use client'

import CourierOverviewPage from '@/components/apps/shared/courier-overview-page'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { delhiveryAppContent } from '@/data/delhivery'
import { useCopy } from '@/hooks/use-copy'

/**
 * `/apps/delhivery` (Figma 928:11256 "Delhivery · Overview"): wallet, booked today, in transit
 * and RTO this month; the newest Delhivery shipments; its pickup locations and the connection.
 * The baseline the other courier apps copy. The app bar above carries the tracking pill.
 */
export default function OverviewPage() {
  // Hooks
  const { overview: copy } = useCopy(delhiveryAppContent)

  // Helpers
  const connectionRows = (saved: FieldValues | null, tested: boolean) => {
    const c = copy.connection
    const key = saved?.apiToken?.trim() ?? ''
    return [
      { label: c.account, value: saved?.clientName?.trim() || c.unknown },
      { label: c.apiKey, value: key ? `${key} · ${tested ? c.works : c.saved}` : c.unknown },
      { label: c.tracking, value: saved?.webhookSecret?.trim() ? c.webhookOn : c.polled },
      { label: c.pickupName, value: saved?.pickupLocationName?.trim() || c.unknown },
    ]
  }

  return <CourierOverviewPage provider="delhivery" copy={copy} connectionRows={connectionRows} />
}
