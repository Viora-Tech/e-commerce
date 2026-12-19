import { ActivityIndicator, FlatList, Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useOlderMessages } from '@/hooks/use-inbox'
import { useTheme } from '@/hooks/use-theme'
import { dayLabel, type ThreadItem, threadItems } from '@/lib/chat-thread'
import { useCopy } from '@/lib/copy'
import type { Outgoing } from '@/lib/outbox-rules'
import type { ChatPage, ChatMessage as Message } from '@/lib/people-types'
import { serverDate } from '@/lib/server-date'
import ChatMessage from './chat-message'
import OutgoingMessage from './outgoing-message'
import PillButton from './pill-button'

type ChatThreadListProps = {
  chat: ChatPage
  outgoing: Outgoing[]
  /** Left out when the member may not reply. */
  onWriteAgain?: (body: string) => void
}

/** A message this young has just arrived, so it slides in. */
const FRESH_MS = 10_000

/** Only the shopper's: a reply from here already slid in when it was sent. */
const isFresh = (m: Message) =>
  m.sender === 'shopper' && Date.now() - serverDate(m.createdAt).getTime() < FRESH_MS

const keyOf = (item: ThreadItem<Message, Outgoing>) => item.key

/** The messages, newest at the bottom; scrolling up reads the page before. */
export default function ChatThreadList({ chat, outgoing, onWriteAgain }: ChatThreadListProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const common = useCopy(commonCopy, commonHi)
  const { colors } = useTheme()
  const older = useOlderMessages(chat.conversation.id)

  // Event handlers
  const handleOlder = () => {
    const oldest = chat.messages[0]
    if (chat.hasMore && oldest && !older.isPending) older.mutate(oldest.id)
  }

  // Render logic
  const { conversation, messages, cards } = chat
  const items = threadItems(messages, outgoing)
  // "Seen" stands under the last reply the shopper has seen, as in the admin.
  const seenUpTo = conversation.shopperSeenMessageId
  const seenId = seenUpTo
    ? messages.findLast(
        (m) => (m.sender === 'staff' || m.sender === 'ai') && m.kind !== 'note' && m.id <= seenUpTo,
      )?.id
    : undefined
  const top = older.isPending ? (
    <ActivityIndicator color={colors.muted} className="py-4" />
  ) : older.isError ? (
    <View className="items-center py-3">
      <PillButton label={common.retry} tone="light" size="small" onPress={handleOlder} />
    </View>
  ) : undefined

  // Early returns
  if (items.length === 0) {
    return (
      <View className="flex-1 items-center justify-center">
        <Text className="font-body text-body text-muted">{copy.chat.empty}</Text>
      </View>
    )
  }

  return (
    <FlatList
      inverted
      data={items}
      keyExtractor={keyOf}
      renderItem={({ item }) =>
        item.kind === 'day' ? (
          <View className="self-center rounded-full bg-tray px-3 py-1">
            <Text className="font-body-medium text-mini text-muted">{dayLabel(item.at, copy)}</Text>
          </View>
        ) : item.kind === 'outgoing' ? (
          <OutgoingMessage outgoing={item.outgoing} />
        ) : (
          <ChatMessage
            message={item.message}
            cards={cards}
            seen={item.message.id === seenId}
            fresh={isFresh(item.message)}
            onWriteAgain={onWriteAgain}
          />
        )
      }
      onEndReached={older.isError ? undefined : handleOlder}
      onEndReachedThreshold={0.4}
      ListFooterComponent={top}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      className="flex-1"
      contentContainerClassName="gap-2.5 px-4 py-4"
    />
  )
}
