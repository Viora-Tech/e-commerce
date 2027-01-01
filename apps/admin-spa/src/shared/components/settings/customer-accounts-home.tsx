'use client'

import {
  LinkIcon,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  UserCircle,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import CopyField from '@/components/fields/copy-field'
import Link from '@/components/layout/link'
import PaymentsSection from '@/components/payments/payments-section'
import { customerAccountsContent } from '@/data/customer-accounts'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { useDrillNav } from './settings-drill'

type CustomerAccountsHomeProps = {
  /** Each detail row's current value, by drill id ("Email code", "Anyone can check out"). */
  values: Record<'checkout' | 'sign-in' | 'providers', string>
  /** The store's public `/account` address. */
  accountUrl: string
}

type Row = {
  id: string
  icon: ReactNode
  title: string
  hint: string
  /** Opens a drill detail, or goes to another settings page. */
  open?: string
  href?: string
}

/** The square icon tile Shopify puts before a row. */
const tile = (icon: ReactNode) => (
  <span
    aria-hidden="true"
    className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
  >
    {icon}
  </span>
)

/**
 * Settings → Customer accounts' first screen, as Shopify's page (owner, 1 Dec 2026): a heading
 * over each card, icon rows with one quiet line and a Manage button, and the account URL to
 * copy. Every detail still opens in place (`?open=`), so old links keep working.
 */
export default function CustomerAccountsHome({ values, accountUrl }: CustomerAccountsHomeProps) {
  // Hooks
  const copy = useCopy(customerAccountsContent)
  const open = useDrillNav()

  // Helpers
  const row = (r: Row) => (
    <li key={r.id} className="flex items-center gap-3 px-5 py-4">
      {tile(r.icon)}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium text-ink-strong">{r.title}</span>
        <span className="text-caption text-muted-foreground">{r.hint}</span>
      </span>
      {r.href ? (
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href={r.href} />}>
          {copy.home.manage}
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => open(r.open ?? r.id)}>
          {copy.home.manage}
        </Button>
      )}
    </li>
  )

  // Render logic
  const h = copy.home
  const signIn: Row[] = [
    {
      id: 'sign-in',
      icon: <ShieldCheck />,
      title: copy.methods.heading,
      hint: `${h.methodsHint}: ${values['sign-in']}`,
      open: 'sign-in',
    },
    {
      id: 'providers',
      icon: <UserCircle />,
      title: copy.providers.heading,
      hint: values.providers === copy.rows.none ? h.providersHint : values.providers,
      open: 'providers',
    },
    {
      id: 'more-sign-in',
      icon: <LinkIcon />,
      title: copy.extras.heading,
      hint: h.extrasHint,
      open: 'more-sign-in',
    },
  ]
  const account: Row[] = [
    {
      id: 'order-actions',
      icon: <RotateCcw />,
      title: h.orderActions,
      hint: h.orderActionsHint,
      href: routes.settings.returns(),
    },
    {
      id: 'deletion',
      icon: <Trash2 />,
      title: copy.deletion.heading,
      hint: h.deletionHint,
      open: 'deletion',
    },
  ]
  return (
    <div className="flex flex-col gap-6">
      <PaymentsSection id="accounts-checkout" heading={h.checkoutHeading}>
        {row({
          id: 'checkout',
          icon: <ShoppingCart />,
          title: copy.checkout.heading,
          hint: `${h.checkoutHint}: ${values.checkout}`,
          open: 'checkout',
        })}
      </PaymentsSection>

      <section aria-labelledby="accounts-heading" className="flex flex-col gap-3">
        <h2 id="accounts-heading" className="text-card-title text-ink-strong">
          {h.accountsHeading}
        </h2>
        <ul className="flex flex-col overflow-hidden rounded-lg surface-card [&>li]:border-hairline [&>li]:border-b [&>li:last-child]:border-b-0">
          {signIn.map(row)}
        </ul>
        <ul className="flex flex-col overflow-hidden rounded-lg surface-card [&>li]:border-hairline [&>li]:border-b [&>li:last-child]:border-b-0">
          {account.map(row)}
          <li className="flex flex-col gap-3 px-5 py-4">
            <div className="flex items-center gap-3">
              {tile(<LinkIcon />)}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body font-medium text-ink-strong">{h.url}</span>
                <span className="text-caption text-muted-foreground">{h.urlHint}</span>
              </span>
            </div>
            <CopyField id="account-url" value={accountUrl} />
          </li>
        </ul>
      </section>
    </div>
  )
}
