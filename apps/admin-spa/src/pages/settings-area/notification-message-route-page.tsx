import { useParams } from '@tanstack/react-router'
import MessagePage from '@/components/notifications/message-page'

/** Settings › Notifications › one customer message: its preview, test and on/off. */
export default function NotificationMessageRoutePage() {
  // Hooks
  const { messageId } = useParams({ from: '/_admin/settings/notifications/$messageId/' })

  // Render logic
  return <MessagePage messageId={messageId} />
}
