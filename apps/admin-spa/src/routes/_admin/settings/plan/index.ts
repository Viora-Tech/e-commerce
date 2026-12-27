import { planQuery } from '@spa/lib/settings-queries'
import PlanRoutePage from '@spa/pages/settings-area/plan-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { billingContent } from '@/data/billing'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/plan/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, c] = await Promise.all([
        context.queryClient.ensureQueryData(planQuery()),
        getCopy(billingContent),
      ])
      return { title: c.title }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? billingContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(PlanRoutePage),
})
