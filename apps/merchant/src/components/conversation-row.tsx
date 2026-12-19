import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { shortAgo } from '@/lib/chat-thread'
import { fill, useCopy } from '@/lib/copy'
import { tabCount } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { ConversationRow as Conversation } from '@/lib/people-types'
import AvatarInitial from './avatar-initial'
import ChannelChip from './channel-chip'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ConversationRowProps = { chat: Conversation }

/** One chat in the Inbox (Figma V2): who, where from, when, the last words and what is unread. */
export default function ConversationRow({ chat }: ConversationRowProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/chat/[id]', params: { id: chat.id } })

  // Render logic
  const name = chat.name?.trim() || chat.email || copy.guest
  const text = chat.lastMessagePreview ?? ''
  const preview =
    chat.lastSender === 'staff'
      ? fill(copy.team, { text })
      : chat.lastSender === 'ai'
        ? fill(copy.ai, { text })
        : text
  const unread = chat.unreadStaff > 0
  const when = shortAgo(chat.lastMessageAt, copy)

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={[
        name,
        copy.channel[chat.channel],
        unread ? fill(copy.unreadMeta, { n: chat.unreadStaff }) : null,
        preview,
        when,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={handlePress}
      className="flex-row gap-3 rounded-field p-3 active:bg-chip"
    >
      <AvatarInitial name={name} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-shrink font-body-semibold text-row tracking-name text-ink"
          >
            {name}
          </Text>
          <ChannelChip channel={chat.channel} />
          <Text className="ml-auto font-body text-small text-muted">{when}</Text>
        </View>
        <View className="flex-row items-center gap-3">
          <Text
            numberOfLines={1}
            className={`min-w-0 flex-1 text-note ${unread ? 'font-body-medium text-ink' : 'font-body text-muted'}`}
          >
            {preview}
          </Text>
          {unread ? (
            <View className="min-h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5">
              <Text className="font-body-semibold text-mini text-on-accent">
                {tabCount(chat.unreadStaff)}
              </Text>
            </View>
          ) : null}
        </View>
        {chat.needsHuman || chat.status === 'closed' ? (
          <View className="flex-row flex-wrap gap-1.5 pt-1">
            {chat.needsHuman ? <StatusChip tone="warn" label={copy.needsPerson} /> : null}
            {chat.status === 'closed' ? <StatusChip tone="idle" label={copy.closed} /> : null}
          </View>
        ) : null}
      </View>
    </PressScale>
  )
}
