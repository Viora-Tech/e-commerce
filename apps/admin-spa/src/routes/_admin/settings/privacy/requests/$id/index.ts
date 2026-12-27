import DataRequestRoutePage from '@spa/pages/settings-area/data-request-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/privacy/requests/loading'

export const Route = createFileRoute('/_admin/settings/privacy/requests/$id/')({
  head: () => ({ meta: [{ title: 'Data request' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(DataRequestRoutePage),
})
