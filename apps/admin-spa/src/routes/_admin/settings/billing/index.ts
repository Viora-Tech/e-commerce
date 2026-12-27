import { billingQuery } from '@spa/lib/settings-queries'
import BillingRoutePage from '@spa/pages/settings-area/billing-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import { billingPageContent } from '@/data/billing-page'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/billing/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const [, c] = await Promise.all([
        context.queryClient.ensureQueryData(billingQuery()),
        getCopy(billingPageContent),
      ])
      return { title: c.title }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? billingPageContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(BillingRoutePage),
})
