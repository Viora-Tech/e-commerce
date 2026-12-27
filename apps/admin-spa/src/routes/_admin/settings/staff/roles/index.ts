import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/staff/roles/loading'
import RolesPage from '@/components/staff/roles-page'
import { staffContent } from '@/data/staff'

export const Route = createFileRoute('/_admin/settings/staff/roles/')({
  head: () => ({ meta: [{ title: staffContent.roles.heading }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(RolesPage),
})
