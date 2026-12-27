import { domainsQuery } from '@spa/lib/settings-queries'
import DomainDetailRoutePage from '@spa/pages/settings-area/domain-detail-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/loading'

export const Route = createFileRoute('/_admin/settings/domains/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(domainsQuery())
      if (!data.domains.some((d) => d.id === params.id)) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: 'Domain' }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(DomainDetailRoutePage),
})
