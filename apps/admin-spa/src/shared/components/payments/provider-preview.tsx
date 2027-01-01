'use client'

import { ChevronDown, PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import SettingsCard from '@/components/settings/settings-card'
import { addProviderContent } from '@/data/payment-providers'
import { type gatewayCatalogue, methodNames, paymentsSetupContent } from '@/data/payments-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import GatewayLogo from './gateway-logo'
import type { GatewayApp } from './types'

type ProviderPreviewProps = {
  /** The provider as the catalogue lists it. */
  entry: (typeof gatewayCatalogue)[number]
  /** Its app in this deployment; null when it is not shipped yet (Coming soon). */
  gateway: GatewayApp | null
}

/**
 * A provider's page before it is connected, copied from Shopify's provider page in the Add
 * provider flow: the name with its ways to pay under it, Connect at the top right (Shopify's
 * Install), an "About <name>" card that folds (fee line, what it is), then its payment methods.
 */
export default function ProviderPreview({ entry, gateway }: ProviderPreviewProps) {
  // Hooks
  const copy = useCopy(addProviderContent)
  const setupCopy = useCopy(paymentsSetupContent)
  const names = useCopy(methodNames)
  const router = useRouter()
  const [connecting, setConnecting] = useState(false)

  // Event handlers
  const handleConnect = async () => {
    if (!gateway) return
    setConnecting(true)
    try {
      if (!gateway.installed) await api.apps.install({ id: gateway.id })
      router.push(routes.apps.connect(gateway.id))
      // A just-installed app gets its sidebar link from the server layout.
      router.refresh()
    } catch {
      toast.error(setupCopy.add.installFailed)
      setConnecting(false)
    }
  }

  // Render logic
  const canConnect = entry.available && gateway !== null
  const d = copy.detail

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={entry.name}
        subtitle={entry.methods.map((m) => names[m].name).join(' · ')}
        back={{ label: copy.title, href: routes.settings.paymentProviders() }}
        lead={{
          kind: 'logo',
          node: <GatewayLogo id={entry.id} monogram={entry.monogram} size="lg" />,
        }}
        badges={canConnect ? undefined : <StatusChip dot={false}>{copy.comingSoon}</StatusChip>}
        actions={
          canConnect ? (
            <Button loading={connecting} disabled={connecting} onClick={handleConnect}>
              <PlugConnect aria-hidden="true" />
              {connecting ? d.connecting : d.connect}
            </Button>
          ) : undefined
        }
      />

      <DataCard className="h-auto p-0">
        <Collapsible defaultOpen>
          <CollapsibleTrigger className="group/about flex w-full items-center justify-between gap-3 rounded-lg px-5 py-4 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="text-card-title text-ink-strong">{d.about(entry.name)}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/about:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-2 px-5 pb-5">
            <p className="text-body text-muted-foreground">{copy.fees(entry.fees)}</p>
            <p className="text-body text-foreground">{entry.blurb}</p>
            {canConnect ? null : (
              <p className="text-body text-muted-foreground">{d.comingSoonHelp}</p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </DataCard>

      <SettingsCard title={d.methods} description={d.methodsHelp(entry.name)}>
        <ul className="flex flex-col divide-y">
          {entry.methods.map((m) => (
            <li key={m} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
              <span className="text-body font-medium text-ink-strong">{names[m].name}</span>
              <span className="text-caption text-muted-foreground">{names[m].help}</span>
            </li>
          ))}
        </ul>
      </SettingsCard>
    </div>
  )
}
