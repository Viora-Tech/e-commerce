import { staffRolesQuery } from '@spa/lib/settings-queries'
import RoleDetailRoutePage from '@spa/pages/settings-area/role-detail-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/settings/staff/roles/loading'
import { staffContent } from '@/data/staff'

export const Route = createFileRoute('/_admin/settings/staff/roles/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(staffRolesQuery())
      if (!data.some((r) => r.id === params.id)) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: staffContent.roleForm.editTitle }] }),
  pendingComponent: inSettings(Pending),
  notFoundComponent: inSettings(Missing),
  component: inSettings(RoleDetailRoutePage),
})
