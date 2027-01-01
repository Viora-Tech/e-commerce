'use client'

import type { AppBill, PlanView } from '@commerce/core'
import type { NextBill } from '@commerce/core/billing'
import { CircleAlert, CreditCard, Download, ReceiptIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import { billingContent } from '@/data/billing'
import { billingPageContent } from '@/data/billing-page'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { billLines } from '@/lib/billing-lines'
import { downloadCsv, toCsv } from '@/lib/csv'
import { routes } from '@/lib/routes'
import type { AutopayState } from './autopay-row'
import BillingCycleCard from './billing-cycle-card'
import PastBillsCard from './past-bills-card'

type BillingPageProps = {
  view: PlanView
  appBills: AppBill[]
  /** Paid app names by id. */
  appNames: Record<string, string>
  autopay: AutopayState
  /** `projectNextBill` for this store; null with nothing to renew. */
  nextBill: NextBill | null
}

/**
 * Settings › Billing, laid out as Shopify's (owner, 1 Dec 2026): Billing profile top right, the
 * current billing cycle card, then Past bills with Export bills, status tabs and one table of
 * every plan, per-order fee and app bill. Everything is read from the store's real bills.
 */
export default function BillingPage({
  view,
  appBills,
  appNames,
  autopay,
  nextBill,
}: BillingPageProps) {
  // Hooks
  const copy = useCopy(billingPageContent)
  const plan = useCopy(billingContent)
  const format = useFormat()

  // Event handlers
  const handleExport = () => {
    const cols = copy.past.columns
    const all = billLines({ plan: view.bills, fees: view.usageBills, apps: appBills })
    const rows = all.map((l) => [
      l.issuedAt.toISOString().slice(0, 10),
      l.number === null ? '' : `#${l.number}`,
      l.kind === 'plan' && l.plan
        ? copy.past.types.plan(plan.plans[l.plan].name)
        : l.kind === 'fees'
          ? copy.past.types.fees(l.subject)
          : copy.past.types.app(appNames[l.subject] ?? l.subject),
      copy.past.states[l.status],
      (l.amountPaise / 100).toFixed(2),
    ])
    downloadCsv(
      copy.past.exportName,
      toCsv([cols.date, cols.number, cols.type, cols.status, `${cols.amount} (INR)`], rows),
    )
  }

  // Render logic
  const lines = billLines({ plan: view.bills, fees: view.usageBills, apps: appBills })

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader
        title={copy.title}
        actions={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.settings.billingProfile()} />}
          >
            <ReceiptIcon aria-hidden="true" />
            {copy.profileAction}
          </Button>
        }
      />
      {view.due ? (
        <Alert>
          <CircleAlert />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {plan.banners.due(
                format.money(view.due.amountPaise),
                format.date(view.due.periodStart),
              )}
            </span>
            {view.due.url ? (
              <Button
                size="sm"
                nativeButton={false}
                render={<a href={view.due.url} target="_blank" rel="noopener noreferrer" />}
              >
                <CreditCard aria-hidden="true" />
                {plan.banners.pay}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {view.unpaidFees > 0 ? (
        <Alert>
          <CircleAlert />
          <AlertDescription>
            {plan.banners.unpaidFees(format.money(view.unpaidFees))}
          </AlertDescription>
        </Alert>
      ) : null}
      <section aria-labelledby="billing-cycle" className="flex flex-col gap-3">
        <h2 id="billing-cycle" className="text-card-title text-ink-strong">
          {copy.cycle.heading}
        </h2>
        <BillingCycleCard bill={nextBill} periodStart={view.periodStart} autopay={autopay} linked />
      </section>
      <section aria-labelledby="past-bills" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="past-bills" className="text-card-title text-ink-strong">
            {copy.past.heading}
          </h2>
          {lines.length > 0 ? (
            <Button size="sm" variant="outline" onClick={handleExport}>
              <Download aria-hidden="true" />
              {copy.past.export}
            </Button>
          ) : null}
        </div>
        <PastBillsCard lines={lines} appNames={appNames} />
      </section>
    </div>
  )
}
