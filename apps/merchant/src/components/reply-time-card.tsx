import { Timer } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useReplyTime } from '@/hooks/use-inbox'
import { waitOf } from '@/lib/chat-thread'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import IconTile from './icon-tile'
import TrayCard from './tray-card'

/** The black card on top of the Inbox (Figma V2): how long shoppers wait for a first reply. */
export default function ReplyTimeCard() {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const metrics = useReplyTime(true)

  // Early returns
  const m = metrics.data
  if (!m || m.medianFirstResponseMinutes === null) return null

  // Render logic
  const wait = waitOf(m.medianFirstResponseMinutes, copy)

  return (
    <TrayCard tone="night" edge={copy.reply.edge}>
      <View className="flex-row items-center gap-3 pt-1">
        <IconTile icon={Timer} tone="raised" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-body-semibold text-page tracking-name text-on-night">
            {`${wait.n} ${wait.unit}`}
          </Text>
          <Text className="font-body text-small text-night-muted">{copy.reply.body}</Text>
        </View>
        <Text className="font-body-medium text-small text-night-muted">
          {fill(copy.reply.answered, { n: count(m.answered), m: count(m.conversations) })}
        </Text>
      </View>
    </TrayCard>
  )
}
