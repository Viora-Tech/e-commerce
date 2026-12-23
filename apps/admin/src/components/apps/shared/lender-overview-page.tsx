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
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type LenderOverviewPageProps = {
  /** `snapmint` or `velocity`. */
  providerId: string
  /** The app's Overview copy (already in the member's language). */
  copy: {
    title: string
    subtitle: string
    connected: string
    connectedAndTested: string
    notConnected: string
    connectCta: string
    manage: string
    paymentsCta: string
    capabilitiesHeading: string
    capabilities: string[]
    limitsHeading: string
    limits: string[]
    /** Shown in the test mode bar while on sandbox keys (Velocity: only staff see it). */
    sandboxNote?: string | undefined
  }
  /** The three Connect step titles, for the setup bar. */
  stepTitles: { one: string; two: string; three: string }
}

/** Enabled is not enough: the details must be saved too. */
const isConnected = (saved: FieldValues) => !!saved.merchantId

const modeOf = (saved: FieldValues) => (saved.mode === 'live' ? 'live' : 'test')

const modeBadge = (saved: FieldValues) => <PaymentModeBadge mode={modeOf(saved)} />

/**
 * A lender app's Overview (Snapmint, Velocity) in the app frame of Loyalty and Affiliates: the
 * header with the connection chips, the setup bar with one Connect button until the details are
 * saved, then what the lender does for the store and its limits.
 */
export default function LenderOverviewPage({
  providerId,
  copy,
  stepTitles,
}: LenderOverviewPageProps) {
  // Hooks
  const apps = useCopy(appsContent)

  // Helpers
  const setup = (saved: FieldValues) => (
    <AppSetupBar
      label={apps.setupSteps}
      steps={[
        { id: 'one', label: stepTitles.one, done: !!saved.merchantId },
        { id: 'two', label: stepTitles.two, done: false },
        { id: 'three', label: stepTitles.three, done: false },
      ]}
      body={copy.notConnected}
      action={
        <Button render={<Link href={routes.apps.connect(providerId)} />} nativeButton={false}>
          <PlugConnect aria-hidden="true" />
          {copy.connectCta}
        </Button>
      }
    />
  )

  const connectedBody = (saved: FieldValues) => (
    <div className="flex w-full flex-col gap-3">
      {modeOf(saved) === 'test' ? <TestModeBar variant="card" detail={copy.sandboxNote} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="w-fit"
          render={<Link href={routes.apps.connect(providerId)} />}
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
      providerId={providerId}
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
