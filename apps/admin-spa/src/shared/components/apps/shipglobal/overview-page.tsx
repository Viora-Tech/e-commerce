'use client'

import { SHIPGLOBAL_CAPABILITIES } from '@commerce/shipping-shipglobal/client'
import { PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import AppOverviewPage from '@/components/apps/shared/app-overview-page'
import AppSetupBar from '@/components/apps/shared/app-setup-bar'
import CourierShipmentsLink from '@/components/apps/shared/courier-shipments-link'
import type { OverviewList } from '@/components/apps/shared/overview-list-card'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import Link from '@/components/layout/link'
import { appsContent } from '@/data/apps'
import { shipglobalAppContent } from '@/data/shipglobal'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

const filled = (v: string | undefined) => (v ?? '').trim().length > 0

/** `/apps/shipglobal` in the app frame of Loyalty and Affiliates: the setup bar with one Connect
 *  button until it is connected, then the way into Shipments, and what the app can do. Tracking
 *  comes from ShipGlobal's API, so parcels move along on their own in the Shipments workspace. */
export default function OverviewPage() {
  // Hooks
  const copy = useCopy(shipglobalAppContent)
  const apps = useCopy(appsContent)

  // Helpers
  const setup = (saved: FieldValues) => {
    const s = copy.connect.steps
    const keys = filled(saved.username) && filled(saved.password)
    return (
      <AppSetupBar
        label={apps.setupSteps}
        steps={[
          { id: 'one', label: s.one.title, done: keys },
          { id: 'two', label: s.two.title, done: keys },
          { id: 'three', label: s.three.title, done: false },
        ]}
        body={copy.overview.notConnected}
        action={
          <Button render={<Link href={routes.apps.connect('shipglobal')} />} nativeButton={false}>
            <PlugConnect aria-hidden="true" />
            {copy.overview.connectCta}
          </Button>
        }
      />
    )
  }

  const connectedBody = () => (
    <CourierShipmentsLink
      courier="shipglobal"
      help={copy.overview.goToShipmentsHelp}
      cta={copy.overview.goToShipments}
    />
  )

  // Render logic
  const lists: OverviewList[] = [
    {
      heading: copy.overview.capabilitiesHeading,
      items: SHIPGLOBAL_CAPABILITIES.map((cap) => copy.overview.capabilities[cap] ?? cap),
    },
    {
      heading: copy.overview.notYetSupported,
      items: copy.overview.notYetSupportedItems,
      unavailable: true,
    },
  ]

  return (
    <AppOverviewPage
      providerId="shipglobal"
      kind="shipping"
      copy={copy.overview}
      setup={setup}
      connectedBody={connectedBody}
      lists={lists}
    />
  )
}
