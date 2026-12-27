import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/staff/loading'
import StaffSettings from '@/components/staff/staff-settings'

export const Route = createFileRoute('/_admin/settings/staff/')({
  head: () => ({ meta: [{ title: 'Staff' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(StaffSettings),
})
