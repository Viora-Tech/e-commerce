import { useParams } from '@tanstack/react-router'
import DesignEditorPage from '@/components/notifications/design/design-editor-page'

/** Settings › Notifications › a message › Edit: the email's block editor, full page. */
export default function NotificationEditRoutePage() {
  // Hooks
  const { messageId } = useParams({ from: '/_admin/settings/notifications/$messageId/edit/' })

  // Render logic
  return <DesignEditorPage messageId={messageId} />
}
