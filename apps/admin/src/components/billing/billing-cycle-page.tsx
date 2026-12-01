'use client'

import type { AppBill, PlanView } from '@commerce/core'
import type { NextBill } from '@commerce/core/billing'
import PageHeader from '@/components/layout/page-header'
import { billingContent } from '@/data/billing'
import { billingPageContent } from '@/data/billing-page'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { billAmount } from '@/lib/billing'
import { routes } from '@/lib/routes'
import type { AutopayState } from './autopay-row'
import BillingCycleCard from './billing-cycle-card'

type BillingCyclePageProps = {
  view: PlanView
  appBills: AppBill[]
  appNames: Record<string, string>
  autopay: AutopayState
  nextBill: NextBill | null
}

/**
 * Settings › Billing › Current billing cycle, as Shopify's: the same cycle card, then the
 * Breakdown (plan, this month's per-order fees, renewing apps, Subtotal, GST and the running
 * total), every amount from `projectNextBill`.
 */
export default function BillingCyclePage({
  view,
  appNames,
  autopay,
  nextBill,
}: BillingCyclePageProps) {
  // Hooks
  const copy = useCopy(billingPageContent)
  const planCopy = useCopy(billingContent)
  const format = useFormat()

  // Helpers
  const money = (paise: number) => billAmount(paise, format.intl)

  // Render logic
  const c = copy.cycle
  const plans = planCopy.plans
  const rows = nextBill
    ? [
        { id: 'plan', label: c.plan(plans[nextBill.plan].name), paise: nextBill.planPaise },
        { id: 'fees', label: c.fees, paise: nextBill.feesPaise },
        ...nextBill.apps.map((a) => ({
          id: `app-${a.pluginId}`,
          label: c.app(appNames[a.pluginId] ?? a.pluginId),
          paise: a.pricePaise,
        })),
      ]
    : []
  const subtotal = nextBill ? nextBill.totalPaise - nextBill.gstPaise : 0

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader
        title={c.heading}
        back={{ label: copy.profile.back, href: routes.settings.billing() }}
      />
      <BillingCycleCard bill={nextBill} periodStart={view.periodStart} autopay={autopay} />
      {nextBill ? (
        <section aria-labelledby="cycle-breakdown" className="flex flex-col gap-3">
          <h2 id="cycle-breakdown" className="text-card-title text-ink-strong">
            {c.breakdown}
          </h2>
          <dl className="flex flex-col overflow-hidden rounded-lg surface-card text-body">
            {rows.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 border-b border-line px-4 py-3"
              >
                <dt className="text-foreground">{r.label}</dt>
                <dd className="text-foreground tabular-nums">{money(r.paise)}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <dt className="text-foreground">{c.subtotal}</dt>
              <dd className="text-foreground tabular-nums">{money(subtotal)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <dt className="text-foreground">{c.gst}</dt>
              <dd className="text-foreground tabular-nums">{money(nextBill.gstPaise)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 bg-muted/50 px-4 py-3 font-semibold text-ink-strong">
              <dt>{c.total}</dt>
              <dd className="tabular-nums">{money(nextBill.totalPaise)} INR</dd>
            </div>
          </dl>
          <p className="text-caption text-muted-foreground">{c.feesNote}</p>
        </section>
      ) : null}
    </div>
  )
}
