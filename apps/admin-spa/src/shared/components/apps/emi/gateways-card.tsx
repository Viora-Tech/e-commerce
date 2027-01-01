'use client'

import {
  EMI_PROVIDERS,
  type EmiProvider,
  type EmiProviderStatus,
  type RazorpayEmiSettings,
  type SnapmintEmiSettings,
} from '@commerce/plugin-emi/offer'
import { Accordion } from '@commerce/ui/shadcn/accordion'
import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import GatewayRow from './gateway-row'
import RazorpaySettings from './razorpay-settings'
import SnapmintSettings from './snapmint-settings'

type GatewaysCardProps = {
  /** Each gateway's saved status from the server (what it is connected to). */
  statusOf: (id: EmiProvider) => EmiProviderStatus
  /** The gateways turned on in the form. */
  providers: EmiProvider[]
  onToggle: (id: EmiProvider, on: boolean) => void
  razorpay: RazorpayEmiSettings
  onRazorpay: (next: RazorpayEmiSettings) => void
  snapmint: SnapmintEmiSettings
  onSnapmint: (next: SnapmintEmiSettings) => void
  /** The sample order Razorpay's No Cost EMI hint is worked out on. */
  samplePaise: number
}

const LOGO: Record<EmiProvider, string> = {
  razorpay: '/app-logos/razorpay.svg',
  snapmint: '/emi-logos/snapmint-mark.png',
  velocity: '/emi-logos/velocity-mark.svg',
  cashfree: '/app-logos/cashfree.png',
}

/**
 * The Payment gateways card (9 Dec 2026): one short row per EMI gateway with its status and
 * switch, opening to that gateway's settings. One row open at a time; gateways that are not
 * set up yet sort to the bottom (by the saved status, so a row does not jump when switched).
 */
export default function GatewaysCard({
  statusOf,
  providers,
  onToggle,
  razorpay,
  onRazorpay,
  snapmint,
  onSnapmint,
  samplePaise,
}: GatewaysCardProps) {
  // Hooks
  const copy = useCopy(emiContent)
  const [open, setOpen] = useState<string[]>([])

  // Helpers
  const rank = (id: EmiProvider) => (statusOf(id) === 'ready' ? 0 : 1)
  const actionOf = (id: EmiProvider, name: string) => {
    const on = providers.includes(id)
    const status = statusOf(id)
    if (id === 'cashfree' && status === 'not-connected' && !on) {
      return (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.settings.payments()} />}
        >
          {copy.cashfree.connect}
        </Button>
      )
    }
    return (
      <Switch
        aria-label={copy.provider.showLabel(name)}
        checked={on}
        disabled={id !== 'cashfree' && !on && status === 'not-connected'}
        onCheckedChange={(v) => onToggle(id, v)}
      />
    )
  }

  const bodyOf = (id: EmiProvider) => {
    if (id === 'razorpay') {
      return (
        <RazorpaySettings
          status={statusOf('razorpay')}
          settings={razorpay}
          onChange={onRazorpay}
          samplePaise={samplePaise}
        />
      )
    }
    if (id === 'snapmint') return <SnapmintSettings settings={snapmint} onChange={onSnapmint} />
    return null
  }

  // Render logic
  const ids = [...EMI_PROVIDERS].sort((a, b) => rank(a) - rank(b))

  return (
    <DataCard title={copy.gateways.title} subtitle={copy.gateways.help} flush>
      <Accordion
        value={open}
        onValueChange={(v) => setOpen(v as string[])}
        className="border-t border-hairline"
      >
        {ids.map((id) => (
          <GatewayRow
            key={id}
            value={id}
            logo={LOGO[id]}
            name={copy[id].name}
            help={copy[id].help}
            status={statusOf(id)}
            on={providers.includes(id)}
            action={actionOf(id, copy[id].name)}
          >
            {bodyOf(id)}
          </GatewayRow>
        ))}
      </Accordion>
    </DataCard>
  )
}
