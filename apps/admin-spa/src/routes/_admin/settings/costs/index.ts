import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/costs/loading'
import CostsSettings from '@/components/settings/costs/costs-settings'

export const Route = createFileRoute('/_admin/settings/costs/')({
  head: () => ({ meta: [{ title: 'Costs for profit' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(CostsSettings),
})
