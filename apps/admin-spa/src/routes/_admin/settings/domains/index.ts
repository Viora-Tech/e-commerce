import { domainsQuery } from '@spa/lib/settings-queries'
import DomainsRoutePage from '@spa/pages/settings-area/domains-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/domains/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(domainsQuery())
      if (!data.config) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: 'Domains' }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(DomainsRoutePage),
})
