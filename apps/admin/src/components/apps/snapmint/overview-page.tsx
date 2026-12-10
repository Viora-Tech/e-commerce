'use client'

import { PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import AppOverviewPage from '@/components/apps/shared/app-overview-page'
import AppSetupBar from '@/components/apps/shared/app-setup-bar'
import type { OverviewList } from '@/components/apps/shared/overview-list-card'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import Link from '@/components/layout/link'
import PaymentModeBadge from '@/components/payments/payment-mode-badge'
import TestModeBar from '@/components/payments/test-mode-bar'
import { appsContent } from '@/data/apps'
import { snapmintAppContent } from '@/data/snapmint'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** Enabled is not enough: the details must be saved too. */
const isConnected = (saved: FieldValues) => !!saved.merchantId

const modeOf = (saved: FieldValues) => (saved.mode === 'live' ? 'live' : 'test')

const modeBadge = (saved: FieldValues) => <PaymentModeBadge mode={modeOf(saved)} />

/**
 * `/apps/snapmint` in the app frame of Loyalty and Affiliates: the header with the connection
 * chips, the setup bar with one Connect button until the details are saved, then what Snapmint
 * does for the store and its limits.
 */
export default function OverviewPage() {
  // Hooks
  const { overview: copy, connect } = useCopy(snapmintAppContent)
  const apps = useCopy(appsContent)

  // Helpers
  const setup = (saved: FieldValues) => (
    <AppSetupBar
      label={apps.setupSteps}
      steps={[
        { id: 'one', label: connect.steps.one.title, done: !!saved.merchantId },
        { id: 'two', label: connect.steps.two.title, done: false },
        { id: 'three', label: connect.steps.three.title, done: false },
      ]}
      body={copy.notConnected}
      action={
        <Button render={<Link href={routes.apps.connect('snapmint')} />} nativeButton={false}>
          <PlugConnect aria-hidden="true" />
          {copy.connectCta}
        </Button>
      }
    />
  )

  const connectedBody = (saved: FieldValues) => (
    <div className="flex w-full flex-col gap-3">
      {modeOf(saved) === 'test' ? <TestModeBar variant="card" /> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="w-fit"
          render={<Link href={routes.apps.connect('snapmint')} />}
          nativeButton={false}
        >
          {copy.manage}
        </Button>
        <Button
          variant="outline"
          className="w-fit"
          render={<Link href={routes.settings.payments()} />}
          nativeButton={false}
        >
          {copy.paymentsCta}
        </Button>
      </div>
    </div>
  )

  // Render logic
  const lists: OverviewList[] = [
    { heading: copy.capabilitiesHeading, items: copy.capabilities, bulleted: true },
    { heading: copy.limitsHeading, items: copy.limits, bulleted: true },
  ]

  return (
    <AppOverviewPage
      providerId="snapmint"
      kind="payments"
      copy={copy}
      isConnected={isConnected}
      badges={modeBadge}
      setup={setup}
      connectedBody={connectedBody}
      lists={lists}
    />
  )
}
