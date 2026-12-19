'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from '@/components/layout/link'
import { checkoutPhoneCodeContent } from '@/data/checkout-phone-code'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'

type CheckoutPhoneCodeRowProps = {
  on: boolean
  onChange: (on: boolean) => void
}

/**
 * Settings → Checkout → Customer contact method: fill in a returning shopper's address after a
 * code to their phone. It can be switched on only while the store can really send codes; when it
 * cannot (or no longer can), the row says why, what checkout does meanwhile, and where to fix it.
 */
export default function CheckoutPhoneCodeRow({ on, onChange }: CheckoutPhoneCodeRowProps) {
  // Hooks
  const copy = useCopy(checkoutPhoneCodeContent)
  const { data: status, failed } = useLoad(() => api.checkoutSettings.phoneCode())

  // Render logic
  const canSend = status !== null && (status.whatsapp === 'ready' || status.sms)
  const reason =
    status === null
      ? failed
        ? copy.unknown
        : null
      : status.accountRequired
        ? copy.accountRequired
        : canSend
          ? null
          : copy.cannotSend[status.whatsapp === 'no_template' ? 'noTemplate' : 'notConnected']
  const usable = canSend && status?.accountRequired === false
  const way = status?.accountRequired
    ? { href: routes.settings.customerAccounts(), label: copy.openAccounts }
    : { href: routes.apps.page('whatsapp'), label: copy.openWhatsapp }

  return (
    <Field>
      <div className="flex items-start gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <FieldLabel htmlFor="checkout-phone-code">{copy.label}</FieldLabel>
          <span id="checkout-phone-code-hint" className="text-caption text-muted-foreground">
            {copy.hint} {copy.cost}
          </span>
        </span>
        <Switch
          id="checkout-phone-code"
          aria-describedby="checkout-phone-code-hint checkout-phone-code-status"
          checked={on}
          // What is on can always be switched off.
          disabled={!on && !usable}
          onCheckedChange={onChange}
        />
      </div>
      <p id="checkout-phone-code-status" role="status" className="text-caption empty:hidden">
        {reason ? (
          <span className="text-muted-foreground">
            {reason}{' '}
            {status ? (
              <Link href={way.href} className="text-ink-strong underline underline-offset-2">
                {way.label}
              </Link>
            ) : null}
          </span>
        ) : null}
      </p>
    </Field>
  )
}
