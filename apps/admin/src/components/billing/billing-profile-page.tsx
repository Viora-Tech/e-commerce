'use client'

import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import { billingPageContent } from '@/data/billing-page'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import AutopayRow, { type AutopayState } from './autopay-row'

type BillingProfilePageProps = {
  autopay: AutopayState
  billingReady: boolean
  /** The store's contact email, where bills are sent; null when none is set. */
  invoiceEmail: string | null
}

type ProfileSectionProps = { id: string; title: string; help: string; children: ReactNode }

/**
 * Settings › Billing › Billing profile, as Shopify's: Payment method (UPI AutoPay or pay links),
 * where invoices are emailed, and the billing currency. Only what the store really has: AutoPay
 * turns on and off here; the invoice email is the Store details contact email.
 */
export default function BillingProfilePage({
  autopay,
  billingReady,
  invoiceEmail,
}: BillingProfilePageProps) {
  // Hooks
  const copy = useCopy(billingPageContent)

  // Render logic
  const p = copy.profile

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader title={p.title} back={{ label: p.back, href: routes.settings.billing() }} />
      <ProfileSection id="profile-method" title={p.method} help={p.methodHelp}>
        <AutopayRow autopay={autopay} billingReady={billingReady} />
      </ProfileSection>
      <ProfileSection id="profile-invoices" title={p.invoices} help={p.invoicesHelp}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body text-foreground">
            {invoiceEmail ? p.invoicesTo(invoiceEmail) : p.noEmail}
          </p>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.settings.store()} />}
          >
            {p.change}
          </Button>
        </div>
      </ProfileSection>
      <ProfileSection id="profile-currency" title={p.currency} help={p.currencyHelp}>
        <p className="text-body text-foreground">{p.currencyValue}</p>
      </ProfileSection>
    </div>
  )
}

/** One Shopify-style block: a heading with its grey line, then a card. */
function ProfileSection({ id, title, help, children }: ProfileSectionProps) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h2 id={id} className="text-card-title text-ink-strong">
          {title}
        </h2>
        <p className="text-caption text-muted-foreground">{help}</p>
      </header>
      <div className="rounded-lg surface-card p-4">{children}</div>
    </section>
  )
}
