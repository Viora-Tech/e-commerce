import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/privacy/requests/loading'
import DataRequestQueue from '@/components/privacy/data-request-queue'

export const Route = createFileRoute('/_admin/settings/privacy/requests/')({
  head: () => ({ meta: [{ title: 'Data requests' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(DataRequestQueue),
})
