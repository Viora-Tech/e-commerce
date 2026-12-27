import { automationsQuery } from '@spa/lib/growth-queries'
import AutomationsRoutePage from '@spa/pages/growth-area/automations-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/automations/loading'

export const Route = createFileRoute('/_admin/growth/automations/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const data = await context.queryClient.fetchQuery(automationsQuery())
      if (data.redirect) throw redirect({ href: data.redirect })
      return data
    }),
  head: () => ({ meta: [{ title: 'Automations' }] }),
  pendingComponent: Pending,
  component: AutomationsRoutePage,
})
