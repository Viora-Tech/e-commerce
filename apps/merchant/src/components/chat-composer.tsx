import { MESSAGE_MAX, whatsappReplyOpen } from '@commerce/core/inbox'
import { ArrowUp, Clock3, Lock } from 'lucide-react-native'
import { useEffect, useRef } from 'react'
import { Text, TextInput, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useNow } from '@/hooks/use-now'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { sendReply } from '@/lib/outbox'
import type { ChatConversation } from '@/lib/people-types'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'
import ReplyIdeas from './reply-ideas'

type ChatComposerProps = {
  chat: ChatConversation
  canReply: boolean
  waitingFor: string | null
  draft: string
  onDraft: (draft: string) => void
}

/**
 * Where a reply is written (Figma V2). Only the Send button sends. When the role may not reply,
 * the sender is blocked or WhatsApp's 24 hours are over, it says so and there is no box.
 */
export default function ChatComposer({
  chat,
  canReply,
  waitingFor,
  draft,
  onDraft,
}: ChatComposerProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const { scheme, colors } = useTheme()
  const now = useNow()
  // The words already handed over: a second tap before the box empties must not send them again.
  const handedOver = useRef<string | null>(null)

  useEffect(() => {
    if (!draft) handedOver.current = null
  }, [draft])

  // Event handlers
  const handleSend = () => {
    const body = draft.trim()
    if (!body || handedOver.current === draft) return
    handedOver.current = draft
    sendReply(chat.id, body)
    onDraft('')
  }

  // Render logic
  const words = copy.chat
  const open = whatsappReplyOpen(
    { channel: chat.channel, sessionExpiresAt: chat.replyWindowEndsAt },
    now,
  )
  const stop = !canReply
    ? { icon: Lock, title: words.readOnly }
    : chat.status === 'blocked'
      ? { icon: Lock, title: words.blocked }
      : !open
        ? { icon: Clock3, title: words.windowTitle, body: words.windowBody }
        : null

  // Early returns
  if (stop) {
    const Icon = stop.icon
    return (
      <View className="mx-4 flex-row gap-3 rounded-card bg-tray p-4">
        <Icon size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-body-semibold text-body text-ink">{stop.title}</Text>
          {stop.body ? <Text className="font-body text-note text-muted">{stop.body}</Text> : null}
        </View>
      </View>
    )
  }

  const hint = chat.aiActive ? words.aiActive : chat.status === 'closed' ? words.closedHint : null
  const ready = draft.trim() !== ''

  return (
    <View className="gap-2">
      {ready ? null : (
        <ReplyIdeas conversationId={chat.id} waitingFor={waitingFor} onPick={onDraft} />
      )}
      {hint ? <Text className="px-5 font-body text-small text-muted">{hint}</Text> : null}
      <View className="flex-row items-end gap-2 px-4">
        <View
          style={pillShadow(colors)}
          className="min-h-12 min-w-0 flex-1 justify-center rounded-[1.5rem] bg-surface px-4"
        >
          <TextInput
            value={draft}
            onChangeText={onDraft}
            multiline
            maxLength={MESSAGE_MAX}
            accessibilityLabel={words.field}
            placeholder={words.field}
            placeholderTextColor={colors.muted}
            keyboardAppearance={scheme}
            className="max-h-32 py-3 font-body text-row text-ink"
          />
        </View>
        <PressScale
          haptic
          accessibilityRole="button"
          accessibilityLabel={words.send}
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={handleSend}
          className={`size-12 items-center justify-center rounded-full bg-accent ${ready ? '' : 'opacity-50'}`}
        >
          <ArrowUp size={20} color={colors['on-accent']} strokeWidth={ICON_STROKE} />
        </PressScale>
      </View>
    </View>
  )
}
