import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/store/loading'
import GeneralSettings from '@/components/settings/general-settings'

export const Route = createFileRoute('/_admin/settings/store/')({
  head: () => ({ meta: [{ title: 'Store details' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(GeneralSettings),
})
