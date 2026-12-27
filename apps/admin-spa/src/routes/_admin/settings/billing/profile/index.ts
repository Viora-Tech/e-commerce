import { billingProfileQuery } from '@spa/lib/settings-queries'
import BillingProfileRoutePage from '@spa/pages/settings-area/billing-profile-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { billingPageContent } from '@/data/billing-page'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/billing/profile/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, c] = await Promise.all([
        context.queryClient.ensureQueryData(billingProfileQuery()),
        getCopy(billingPageContent),
      ])
      return { title: c.profile.title }
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? billingPageContent.profile.title }],
  }),
  pendingComponent: inSettings(Pending),
  component: inSettings(BillingProfileRoutePage),
})
