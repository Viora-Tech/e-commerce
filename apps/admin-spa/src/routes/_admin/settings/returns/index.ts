import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/returns/loading'
import ReturnsSettings from '@/components/settings/returns-settings'

export const Route = createFileRoute('/_admin/settings/returns/')({
  head: () => ({ meta: [{ title: 'Returns' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(ReturnsSettings),
})
