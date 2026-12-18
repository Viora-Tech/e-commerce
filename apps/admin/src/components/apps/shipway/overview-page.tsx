'use client'

import { SHIPWAY_CAPABILITIES } from '@commerce/shipping-shipway/client'
import { Truck } from '@commerce/ui/icons'
import CourierShipmentsLink from '@/components/apps/shared/courier-shipments-link'
import CourierWebhookCard from '@/components/apps/shared/courier-webhook-card'
import ProviderOverviewPage, {
  type OverviewList,
} from '@/components/apps/shared/provider-overview-page'
import DataCard from '@/components/layout/data-card'
import { shipwayAppContent } from '@/data/shipway'
import { useCopy } from '@/hooks/use-copy'

const PROVIDER_ID = 'shipway'

/** `/apps/shipway`: status, what the connector can do, how Shipway insures parcels, the
 *  tracking webhook address (with its token), and a way into the shared Shipments workspace. */
export default function OverviewPage() {
  // Hooks
  const { overview: copy } = useCopy(shipwayAppContent)

  // Helpers
  const connectedBody = () => (
    <CourierShipmentsLink
      courier="shipway"
      help={copy.goToShipmentsHelp}
      cta={copy.goToShipments}
    />
  )

  // Render logic
  const lists: OverviewList[] = [
    {
      heading: copy.capabilitiesHeading,
      items: SHIPWAY_CAPABILITIES.map((cap) => copy.capabilities[cap] ?? cap),
    },
    { heading: copy.notYetSupported, items: copy.notYetSupportedItems, unavailable: true },
  ]

  return (
    <ProviderOverviewPage
      providerId={PROVIDER_ID}
      kind="shipping"
      icon={<Truck aria-hidden="true" />}
      copy={copy}
      connectedBody={connectedBody}
      lists={lists}
      footer={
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
