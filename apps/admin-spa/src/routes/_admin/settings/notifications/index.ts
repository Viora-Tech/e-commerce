import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/notifications/loading'
import NotificationsPage from '@/components/notifications/notifications-page'

export const Route = createFileRoute('/_admin/settings/notifications/')({
  head: () => ({ meta: [{ title: 'Notifications' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(NotificationsPage),
})
