import { planQuery } from '@spa/lib/settings-queries'
import ChangePlanRoutePage from '@spa/pages/settings-area/change-plan-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { billingContent } from '@/data/billing'
import { getCopy } from '@/lib/copy-server'
import { routes } from '@/lib/routes'

/** A Koomerce store has nothing to choose: Change plan opens Plan. */
export const Route = createFileRoute('/_admin/settings/plan/change/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [data, c] = await Promise.all([
        context.queryClient.ensureQueryData(planQuery()),
        getCopy(billingContent),
      ])
      // A Koomerce store has nothing to choose.
      if (data.view.unlimited) throw redirect({ href: routes.settings.plan() })
      return { title: c.changePlan.title }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? billingContent.changePlan.title }],
  }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ChangePlanRoutePage),
})
