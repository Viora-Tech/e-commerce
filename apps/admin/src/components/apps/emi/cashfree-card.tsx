'use client'

import type { EmiProviderStatus } from '@commerce/plugin-emi/offer'
import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from 'next/link'
import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import ProviderCardHead from './provider-card-head'

type CashfreeCardProps = {
  status: EmiProviderStatus
  on: boolean
  onToggle: (on: boolean) => void
}

/**
 * Cashfree EMI's card (Figma frame 3): the switch once Cashfree takes payments, else "Connect
 * Cashfree" to the payment settings. Its plans are a simple estimate from the price.
 */
export default function CashfreeCard({ status, on, onToggle }: CashfreeCardProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const c = copy.cashfree

  return (
    <DataCard>
      <ProviderCardHead
        logo="/app-logos/cashfree.png"
        name={c.name}
        help={c.help}
        status={status}
        action={
          status === 'not-connected' && !on ? (
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href={routes.settings.payments()} />}
            >
              {c.connect}
            </Button>
          ) : (
            <Switch
              aria-label={copy.provider.showLabel(c.name)}
              checked={on}
              onCheckedChange={onToggle}
            />
          )
        }
      />
    </DataCard>
  )
}
