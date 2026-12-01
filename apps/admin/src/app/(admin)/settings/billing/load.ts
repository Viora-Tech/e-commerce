import { projectNextBill } from '@commerce/core/billing'
import { appRouter, call, serverContext } from '@/lib/api'

/**
 * What Settings › Billing and its current-cycle page read: the plan view, app bills, app names,
 * AutoPay and the projected next bill (the plan at renewal, this month's fees, renewing apps).
 */
export async function loadBilling() {
  const context = await serverContext()
  const [view, paid, apps, autopay] = await Promise.all([
    call(appRouter.billing.view, undefined, { context }),
    call(appRouter.billing.apps, undefined, { context }),
    call(appRouter.apps.list, undefined, { context }).catch(() => []),
    call(appRouter.billing.autopay, undefined, { context }),
  ])
  const nextBill = projectNextBill({
    ...view,
    renewingApps: Object.entries(paid.access).flatMap(([id, a]) =>
      a.state === 'bought' && a.renews ? [id] : [],
    ),
  })
  const appNames: Record<string, string> = Object.fromEntries(
    Object.keys(paid.access).map((id) => [id, apps.find((a) => a.id === id)?.name ?? id]),
  )
  for (const b of paid.bills)
    appNames[b.pluginId] ??= apps.find((a) => a.id === b.pluginId)?.name ?? b.pluginId
  return { view, appBills: paid.bills, appNames, autopay, nextBill }
}
