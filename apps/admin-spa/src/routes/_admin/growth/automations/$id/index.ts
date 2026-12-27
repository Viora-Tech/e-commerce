import { automationQuery, isUuid } from '@spa/lib/growth-queries'
import AutomationRoutePage from '@spa/pages/growth-area/automation-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/automations/[id]/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/growth/automations/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      if (!isUuid(params.id)) throw notFound()
      const data = await context.queryClient.fetchQuery(automationQuery(params.id))
      if (data.redirect) throw redirect({ href: data.redirect })
      if (!data.automation) throw notFound()
      return { title: data.automation.name }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title || 'Automation' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: AutomationRoutePage,
})
