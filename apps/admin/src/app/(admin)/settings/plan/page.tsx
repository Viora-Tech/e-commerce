import type { Metadata } from 'next'
import type { BoughtApp } from '@/components/billing/apps-card'
import PlanPage from '@/components/billing/plan-page'
import { billingContent } from '@/data/billing'
import { appRouter, call, serverContext } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'

export async function generateMetadata(): Promise<Metadata> {
  const copy = await getCopy(billingContent)
  return { title: copy.title }
}

/** Settings › Plan: your plan with this month's usage, and the apps that cost extra. */
export default async function Page() {
  const context = await serverContext()
  const [view, paid, apps] = await Promise.all([
    call(appRouter.billing.view, undefined, { context }),
    call(appRouter.billing.apps, undefined, { context }),
    call(appRouter.apps.list, undefined, { context }).catch(() => []),
  ])
  // Every app that costs extra below a plan (Figma 931:9997): included, bought, or to buy.
  const bought: BoughtApp[] = Object.entries(paid.access).map(([id, access]) => ({
    id,
    name: apps.find((a) => a.id === id)?.name ?? id,
    access: access.state === 'bought' ? access : null,
    status: access,
    due: paid.bills.find((b) => b.pluginId === id && b.status === 'due') ?? null,
  }))
  return <PlanPage view={view} apps={bought} />
}
