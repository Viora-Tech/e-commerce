'use client'

import type { NextBill } from '@commerce/core/billing'
import { ChevronRight, CreditCard } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { billingPageContent } from '@/data/billing-page'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { billAmount } from '@/lib/billing'
import { routes } from '@/lib/routes'
import type { AutopayState } from './autopay-row'

type BillingCycleCardProps = {
  /** `projectNextBill`; null with nothing to renew (no paid time and no trial). */
  bill: NextBill | null
  /** When this cycle started (the plan's period start); null on a trial. */
  periodStart: Date | null
  autopay: AutopayState
  /** The whole amount row opens the current cycle's breakdown (Billing page only). */
  linked?: boolean
}

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const ROW = `flex items-center gap-3 rounded-md transition-colors hover:bg-muted/50 ${FOCUS}`

/**
 * Shopify's "Current billing cycle" card: the running total in rupees with its dates, opening the
 * breakdown, and under it how the bill is paid (UPI AutoPay or a pay link), opening the Billing
 * profile. Amounts come from `projectNextBill` (core), so this is what the next bill will be.
 */
export default function BillingCycleCard({
  bill,
  periodStart,
  autopay,
  linked = false,
}: BillingCycleCardProps) {
  // Hooks
  const copy = useCopy(billingPageContent)
  const format = useFormat()

  // Render logic
  const c = copy.cycle
  const status = autopay.mandate?.status ?? null
  const method =
    status === 'active' ? c.autopayOn : status === 'created' ? c.autopayPending : c.payByLink
  const amount = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <p className="flex items-baseline gap-1.5">
        <span className="text-section-title text-ink-strong tabular-nums">
          {billAmount(bill?.totalPaise ?? 0, format.intl)}
        </span>
        <span className="text-caption text-muted-foreground">INR</span>
      </p>
      <p className="text-caption text-muted-foreground">
        {!bill
          ? c.nothing
          : periodStart
            ? c.runningTotal(format.date(periodStart), format.date(bill.dueAt))
            : c.billedOn(format.date(bill.dueAt))}
      </p>
    </div>
  )

  return (
    <div className="flex flex-col rounded-lg surface-card p-2">
      {linked && bill ? (
        <Link
          href={routes.settings.billingUpcoming()}
          aria-label={c.open}
          className={cn(ROW, 'p-2')}
        >
          {amount}
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ) : (
        <div className="flex p-2">{amount}</div>
      )}
      <div className="mx-2 my-1 border-t border-line" />
      <Link
        href={routes.settings.billingProfile()}
        className={cn(ROW, 'px-2 py-1.5 text-body text-foreground')}
      >
        <CreditCard aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{method}</span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  )
}
