import { useRouter } from 'expo-router'
import { Bell } from 'lucide-react-native'
import { notificationsHi } from '@/data/hi/notifications'
import { notificationsCopy } from '@/data/notifications'
import { useActivity, useMayReadActivity } from '@/hooks/use-activity'
import { attentionItems } from '@/lib/activity'
import { useCopy } from '@/lib/copy'
import IconButton from './icon-button'

/** The bell on Home (Figma V2): opens Notifications, with a dot while something needs someone. */
export default function HomeBell() {
  // Hooks
  const copy = useCopy(notificationsCopy, notificationsHi)
  const router = useRouter()
  const allowed = useMayReadActivity()
  const feed = useActivity(allowed)

  // Early returns
  if (!allowed) return null

  // Render logic
  const waiting = feed.data ? attentionItems(feed.data.attention).length > 0 : false

  return (
    <IconButton
      icon={Bell}
      label={waiting ? copy.openAttention : copy.open}
      dot={waiting}
      onPress={() => router.push('/notifications')}
    />
  )
}
