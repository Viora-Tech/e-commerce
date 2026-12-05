'use client'

import type { EmiProvider, EmiProviderStatus } from '@commerce/plugin-emi/offer'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import Link from 'next/link'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type ProviderOptionProps = {
  id: EmiProvider
  status: EmiProviderStatus
  checked: boolean
  /** Razorpay's official widget will show (a public key id is saved). */
  officialWidget: boolean
  onCheckedChange: (checked: boolean) => void
}

/** The payment company's name in "Connect X" (not the option's longer label). */
const COMPANY: Record<EmiProvider, string> = {
  razorpay: 'Razorpay',
  snapmint: 'Snapmint',
  cashfree: 'Cashfree',
}

/**
 * One EMI provider to tick, with what it still needs before it shows: a link to connect it,
 * or to turn EMI on at checkout. A provider that is not connected can be unticked but not
 * ticked.
 */
export default function ProviderOption({
  id,
  status,
  checked,
  officialWidget,
  onCheckedChange,
}: ProviderOptionProps) {
  // Hooks
  const { providers: copy } = useCopy(emiContent)

  // Event handlers
  const handleChange = (on: boolean) => onCheckedChange(on)

  // Render logic
  const option = copy.options[id]
  const inputId = `emi-provider-${id}`
  const company = COMPANY[id]

  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={inputId}
        className="mt-0.5"
        checked={checked}
        disabled={!checked && status === 'not-connected'}
        onCheckedChange={(on) => handleChange(on === true)}
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={inputId} className="text-body">
          {option.label}
        </label>
        <span className="text-caption text-muted-foreground">{option.help}</span>
        {status === 'ready' ? (
          <span className="text-caption text-success">
            {copy.ready}
            {id === 'razorpay' && officialWidget ? ` · ${copy.officialWidget}` : null}
          </span>
        ) : status === 'not-connected' ? (
          <span className="text-caption text-muted-foreground">
            {copy.notConnected(company)}{' '}
            <Link href={routes.apps.page(id)} className="font-medium underline">
              {copy.connectLink(company)}
            </Link>
          </span>
        ) : (
          <span className="text-caption text-muted-foreground">
            {copy.emiOff}{' '}
            <Link href={routes.settings.payments()} className="font-medium underline">
              {copy.emiOffLink}
            </Link>
          </span>
        )}
      </div>
    </div>
  )
}
