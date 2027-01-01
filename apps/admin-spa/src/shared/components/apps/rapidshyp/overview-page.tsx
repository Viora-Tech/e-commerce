'use client'

import CourierOverviewPage from '@/components/apps/shared/courier-overview-page'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { rapidshypAppContent } from '@/data/rapidshyp'
import { useCopy } from '@/hooks/use-copy'

/**
 * `/apps/rapidshyp`: laid out like Delhivery · Overview (Figma 928:11256). Wallet (typed in:
 * RapidShyp has no balance API), booked today, in transit, RTO; the newest RapidShyp shipments;
 * its pickup locations and the connection. Tracking is always polled (no webhook documented).
 */
export default function OverviewPage() {
  // Hooks
  const { overview: copy } = useCopy(rapidshypAppContent)

  // Helpers
  const connectionRows = (saved: FieldValues | null, tested: boolean) => {
    const c = copy.connection
    const key = saved?.apiKey?.trim() ?? ''
    return [
      { label: c.storeName, value: saved?.storeName?.trim() || c.unknown },
      { label: c.apiKey, value: key ? `${key} · ${tested ? c.works : c.saved}` : c.unknown },
      { label: c.tracking, value: c.polled },
      { label: c.pickupName, value: saved?.pickupAddressName?.trim() || c.unknown },
    ]
  }

  return <CourierOverviewPage provider="rapidshyp" copy={copy} connectionRows={connectionRows} />
}
