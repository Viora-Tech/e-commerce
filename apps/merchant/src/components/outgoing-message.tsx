import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useCopy } from '@/lib/copy'
import { dropReply, retryReply } from '@/lib/outbox'
import type { Outgoing } from '@/lib/outbox-rules'
import Bubble from './bubble'
import PressScale from './press-scale'

type OutgoingMessageProps = { outgoing: Outgoing }

/** A reply the server has not confirmed: Sending, or Not sent with Try again and Delete. */
export default function OutgoingMessage({ outgoing }: OutgoingMessageProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)

  // Render logic
  const { chat } = copy
  const { clientId, state, reason } = outgoing
  const meta =
    state === 'sending' ? (
      <Text className="font-body text-mini text-muted">{chat.sending}</Text>
    ) : (
      <>
        <Text accessibilityRole="alert" className="text-right font-body text-mini text-bad">
          {state === 'unsure' ? chat.offline : [chat.notSent, reason].filter(Boolean).join(' · ')}
        </Text>
        <View className="flex-row gap-5">
          <PressScale accessibilityRole="button" hitSlop={10} onPress={() => dropReply(clientId)}>
            <Text className="py-1 font-body-semibold text-small text-bad">{chat.discard}</Text>
          </PressScale>
          <PressScale
            accessibilityRole="button"
            hitSlop={10}
            haptic
            onPress={() => retryReply(clientId)}
          >
            <Text className="py-1 font-body-semibold text-small text-ink">{chat.retry}</Text>
          </PressScale>
        </View>
      </>
    )

  return <Bubble side="us" body={outgoing.body} meta={meta} fresh={state === 'sending'} />
}
