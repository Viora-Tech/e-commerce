import type { AppBill, PlanBill, UsageBillView } from '@commerce/core'
import type { PlanId } from '@commerce/core/billing'

/** A bill's payment state on Settings › Billing (Shopify's "Payment status"). */
export type BillState = 'due' | 'paid' | 'cancelled' | 'carried' | 'merged'

/** The status tabs above Past bills; `all` keeps every bill. */
export type BillTab = 'all' | 'paid' | 'due' | 'cancelled'

/** One row of Past bills: a plan bill, a month of per-order fees, or a paid app's month. */
export type BillLine = {
  id: string
  kind: 'plan' | 'fees' | 'app'
  /** When the bill was raised: the period start, or the 1st after a fee month. */
  issuedAt: Date
  /** The sales store order number; fee months carried or merged into a later bill have none. */
  number: number | null
  /** Plan bills: the plan; fees: the `YYYY-MM` month; apps: the app id. */
  subject: string
  plan?: PlanId
  status: BillState
  amountPaise: number
  /** The signed order page: pay while due, the invoice once paid. */
  url: string | null
}

/** The 1st of the month after `YYYY-MM`, when that month's per-order fees are billed. */
export function feeBillDate(month: string): Date {
  const [year, mon] = month.split('-').map(Number)
  return new Date(Date.UTC(year ?? 1970, mon ?? 1, 1))
}

/**
 * Every bill the store has, newest first: plan bills, per-order fee months and paid app months
 * in one list, as Shopify's Past bills lists every charge in one table.
 */
export function billLines(input: {
  plan: PlanBill[]
  fees: UsageBillView[]
  apps: AppBill[]
}): BillLine[] {
  const lines: BillLine[] = [
    ...input.plan.map((b) => ({
      id: `plan:${b.id}`,
      kind: 'plan' as const,
      issuedAt: new Date(b.periodStart),
      number: b.number,
      subject: b.plan,
      plan: b.plan,
      status: b.status,
      amountPaise: b.amountPaise,
      url: b.url,
    })),
    ...input.fees.map((b) => ({
      id: `fees:${b.id}`,
      kind: 'fees' as const,
      issuedAt: feeBillDate(b.month),
      number: null,
      subject: b.month,
      status: b.status,
      amountPaise: b.totalPaise,
      url: b.url,
    })),
    ...input.apps.map((b) => ({
      id: `app:${b.id}`,
      kind: 'app' as const,
      issuedAt: new Date(b.periodStart),
      number: b.number,
      subject: b.pluginId,
      status: b.status === 'active' ? ('paid' as const) : b.status,
      amountPaise: b.amountPaise,
      url: b.url,
    })),
  ]
  return lines.sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime())
}

/** The bills under a status tab. */
export function linesInTab(lines: BillLine[], tab: BillTab): BillLine[] {
  return tab === 'all' ? lines : lines.filter((l) => l.status === tab)
}

/** The id a fee line's "CSV" asks the server for (the usage bill's own id). */
export function usageBillId(line: BillLine): string | null {
  return line.kind === 'fees' ? line.id.slice('fees:'.length) : null
}
