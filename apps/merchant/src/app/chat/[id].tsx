import { useLocalSearchParams, useRouter } from 'expo-router'
import { MessageCircleOff, Phone, User } from 'lucide-react-native'
import { useState } from 'react'
import { KeyboardAvoidingView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import ChatComposer from '@/components/chat-composer'
import ChatOrderCard from '@/components/chat-order-card'
import ChatThreadList from '@/components/chat-thread-list'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useChat, useChatPanel, useMarkSeen } from '@/hooks/use-inbox'
import { useKeyboardOpen } from '@/hooks/use-keyboard-open'
import { useCan, useMember } from '@/hooks/use-member'
import { errorMessage } from '@/lib/auth-api'
import { lastSpoken, windowLeft } from '@/lib/chat-thread'
import { openCall } from '@/lib/contact'
import { useCopy } from '@/lib/copy'
import { useOutbox } from '@/lib/outbox'
import { waiting } from '@/lib/outbox-rules'

/** Space under the box when the phone has no home bar, or the keyboard covers it, in dp. */
const MIN_BOTTOM = 12

/** One chat (Figma V2): the latest order, the messages, and the box to answer in. */
export default function ChatScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(inboxCopy, inboxHi)
  const people = useCopy(customersCopy, customersHi)
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const can = useCan()
  const member = useMember()
  const chat = useChat(id)
  const panel = useChatPanel(id)
  const outbox = useOutbox()
  const [draft, setDraft] = useState('')
  useMarkSeen(id, chat.data)

  // Early returns
  if (!chat.data) {
    const gone = (chat.error as { code?: unknown } | null)?.code === 'NOT_FOUND'
    return (
      <Screen header={<PageHeader back title={copy.title} />} withTabBar={false}>
        {gone ? (
          <EmptyCard icon={MessageCircleOff} title={copy.chat.notFound} />
        ) : chat.isError ? (
          <ErrorCard message={errorMessage(chat.error)} onRetry={() => chat.refetch()} />
        ) : (
          <SkeletonRows rows={5} />
        )}
      </Screen>
    )
  }

  // Render logic
  const { conversation: c, messages } = chat.data
  const phone = c.contactPhone ?? panel.data?.phone ?? null
  const { customerId } = c
  const left =
    c.channel === 'whatsapp' && c.replyWindowEndsAt ? windowLeft(c.replyWindowEndsAt, copy) : null
  const last = lastSpoken(messages)
  const waitingFor = last?.sender === 'shopper' ? last.id : null
  const canReply = can('inbox.reply')
  const order = panel.data?.orders[0]
  const handoff = c.needsHuman ? c.handoffSummary : null

  return (
    <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <PageHeader
          back
          eyebrow={[copy.channel[c.channel], left].filter(Boolean).join(' · ')}
          title={c.name?.trim() || c.email || copy.guest}
          action={
            <View className="flex-row gap-2">
              {customerId && can('customers.read') ? (
                <IconButton
                  icon={User}
                  label={copy.chat.customer}
                  onPress={() =>
                    router.push({ pathname: '/customer/[id]', params: { id: customerId } })
                  }
                />
              ) : null}
              {phone ? (
                <IconButton
                  icon={Phone}
                  label={copy.chat.call}
                  onPress={() => openCall(phone, people.detail.noApp)}
                />
              ) : null}
            </View>
          }
        />
        <View className="gap-2 px-4">
          {order ? <ChatOrderCard order={order} /> : null}
          {handoff ? (
            <View className="gap-0.5 rounded-field bg-warn-soft px-4 py-3">
              <Text className="font-body-semibold text-small text-warn-ink">
                {copy.chat.handoff}
              </Text>
              <Text className="font-body text-note text-warn-ink">{handoff}</Text>
            </View>
          ) : null}
        </View>
        <ChatThreadList
          chat={chat.data}
          outgoing={waiting(outbox, id, messages)}
          onWriteAgain={canReply ? setDraft : undefined}
        />
        <View
          style={{ paddingBottom: keyboard ? MIN_BOTTOM : Math.max(insets.bottom, MIN_BOTTOM) }}
        >
          {member.data ? (
            <ChatComposer
              chat={c}
              canReply={canReply}
              waitingFor={waitingFor}
              draft={draft}
              onDraft={setDraft}
            />
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  )
}
