'use client'

import { CircleCheck, Clock, ReceiptIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import { paymentProvidersContent } from '@/data/payment-providers'
import { gatewayCatalogue, paymentsSetupContent } from '@/data/payments-setup'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import GatewayProblem from './gateway-problem'
import PaymentsSection from './payments-section'
import type { GatewayApp, PaymentsSetup } from './types'

type ProviderAboutCardProps = {
  setup: PaymentsSetup
  gateway: GatewayApp
  onReload: () => Promise<void>
}

/**
 * The top of a provider's page, as Shopify's: "Connected account" (how it is connected, what it
 * is, Manage keys), then a card of icon rows: fees, its last payment and (for the main
 * provider) whether it works, each problem with its one-click fix.
 */
export default function ProviderAboutCard({ setup, gateway, onReload }: ProviderAboutCardProps) {
  // Hooks
  const {
    provider: { about: copy, manageKeys },
  } = useCopy(paymentProvidersContent)
  const { main, methods: methodsCopy } = useCopy(paymentsSetupContent)
  const catalogue = useCopy(gatewayCatalogue)
  const fmt = useFormat()

  // Event handlers
  const handleTurnOnUpi = async () => {
    try {
      await api.payments.saveMethods({
        methods: setup.methods.map((m) => (m.id === 'upi' ? { ...m, on: true } : m)),
      })
      toast.success(methodsCopy.saved)
      await onReload()
    } catch {
      toast.error(methodsCopy.saveFailed)
    }
  }

  // Render logic
  const entry = catalogue.find((g) => g.id === gateway.id)
  // Health and payments are tracked for the main provider only.
  const status = setup.primary?.id === gateway.id ? setup.primary : null
  const healthy = status ? status.problems.length === 0 : null

  return (
    <>
      <PaymentsSection id="provider-account" heading={copy.account}>
        <li className="flex flex-wrap items-center gap-3 px-5 py-4">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-medium text-ink-strong">
              {status?.via === 'oauth' ? main.viaOauth : main.viaKeys}
            </span>
            {entry ? (
              <span className="text-caption text-muted-foreground">{entry.blurb}</span>
            ) : null}
          </span>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.apps.connect(gateway.id)} />}
          >
            {manageKeys}
          </Button>
        </li>
      </PaymentsSection>
      <ul className="flex flex-col overflow-hidden rounded-lg surface-card [&>li]:border-hairline [&>li]:border-b [&>li:last-child]:border-b-0">
        {entry ? <Fact icon={<ReceiptIcon />} label={copy.fees} value={entry.fees} /> : null}
        {status ? (
          <Fact
            icon={<Clock />}
            label={copy.lastPayment}
            value={
              status.lastPayment
                ? `${fmt.money(status.lastPayment.amountPaise)} · ${fmt.ago(status.lastPayment.at)}`
                : copy.noPaymentsYet
            }
          />
        ) : null}
        {healthy === true && gateway.connected ? (
          <Fact icon={<CircleCheck />} label={copy.status} value={main.working} />
        ) : null}
        {status && healthy === false ? (
          <li className="px-5 py-4">
            <ul className="flex flex-col gap-2">
              {status.problems.map((p) => (
                <GatewayProblem
                  key={p.code}
                  problem={p}
                  gatewayId={gateway.id}
                  onFixed={onReload}
                  onTurnOnUpi={handleTurnOnUpi}
                />
              ))}
            </ul>
          </li>
        ) : null}
      </ul>
    </>
  )
}

type FactProps = {
  icon: ReactNode
  label: string
  value: string
}

/** One icon row, Shopify's provider-page detail: the label over its value. */
function Fact({ icon, label, value }: FactProps) {
  return (
    <li className="flex items-start gap-3 px-5 py-4">
      <span aria-hidden="true" className="mt-0.5 text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-medium text-ink-strong">{label}</span>
        <span className="text-caption text-muted-foreground">{value}</span>
      </span>
    </li>
  )
}
