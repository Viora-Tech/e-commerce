import { billingQuery } from '@spa/lib/settings-queries'
import BillingCycleRoutePage from '@spa/pages/settings-area/billing-cycle-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { billingPageContent } from '@/data/billing-page'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/billing/upcoming/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, c] = await Promise.all([
        context.queryClient.ensureQueryData(billingQuery()),
        getCopy(billingPageContent),
      ])
      return { title: c.cycle.heading }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? billingPageContent.cycle.heading }],
  }),
  pendingComponent: inSettings(Pending),
  component: inSettings(BillingCycleRoutePage),
})
