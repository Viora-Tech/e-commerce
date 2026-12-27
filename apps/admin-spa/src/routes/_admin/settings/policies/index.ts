import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/policies/loading'
import PoliciesSettings from '@/components/settings/policies-settings'

export const Route = createFileRoute('/_admin/settings/policies/')({
  head: () => ({ meta: [{ title: 'Policies' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(PoliciesSettings),
})
