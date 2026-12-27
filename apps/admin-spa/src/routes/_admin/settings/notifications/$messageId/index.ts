import NotificationMessageRoutePage from '@spa/pages/settings-area/notification-message-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/notifications/loading'
import { notificationsSettingsContent } from '@/data/notifications'

export const Route = createFileRoute('/_admin/settings/notifications/$messageId/')({
  head: ({ params }) => ({
    meta: [
      { title: notificationsSettingsContent.messages[params.messageId]?.name ?? 'Notification' },
    ],
  }),
  pendingComponent: inSettings(Pending),
  component: inSettings(NotificationMessageRoutePage),
})
