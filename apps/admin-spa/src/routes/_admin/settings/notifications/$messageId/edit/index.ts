import NotificationEditRoutePage from '@spa/pages/settings-area/notification-edit-route-page'
import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/notifications/loading'
import { emailDesignContent } from '@/data/email-design'
import { notificationsSettingsContent } from '@/data/notifications'

export const Route = createFileRoute('/_admin/settings/notifications/$messageId/edit/')({
  head: ({ params }) => ({
    meta: [
      {
        title: emailDesignContent.editor.title(
          notificationsSettingsContent.messages[params.messageId]?.name ?? params.messageId,
        ),
      },
    ],
  }),
  pendingComponent: inSettings(Pending),
  component: inSettings(NotificationEditRoutePage),
})
