import { isDeliveryStatus, whatsappSendErrorOf } from '@commerce/core/inbox'
import { Image } from 'expo-image'
import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { productIdsOf, systemLine } from '@/lib/chat-thread'
import { fill, useCopy } from '@/lib/copy'
import { clock, money } from '@/lib/format'
import type { ChatCards, ChatMessage as Message } from '@/lib/people-types'
import { photoUrl } from '@/lib/photo-url'
import Bubble from './bubble'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'

type ChatMessageProps = {
  message: Message
  cards: ChatCards
  /** The shopper has seen it (store chat; WhatsApp says Read on its own). */
  seen: boolean
  fresh: boolean
  /** Puts a reply WhatsApp refused back in the box; left out when the member may not reply. */
  onWriteAgain?: (body: string) => void
}

const PICTURE = { width: 220, height: 220, borderRadius: 22 } as const

/** One message of the chat: words, picture, product or code, or a quiet line of what happened. */
export default function ChatMessage({
  message,
  cards,
  seen,
  fresh,
  onWriteAgain,
}: ChatMessageProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)

  // Early returns
  if (message.kind === 'system' || message.kind === 'cart_event') {
    const line = systemLine(message.kind, message.payload, copy)
    if (!line) return null
    return (
      <Text className="px-6 text-center font-body text-small text-muted">
        {`${line} · ${clock(message.createdAt)}`}
      </Text>
    )
  }

  // Render logic
  const { chat } = copy
  const { body, payload, kind } = message
  const them = message.sender === 'shopper'
  const note = kind === 'note'
  const status =
    !them && !note && isDeliveryStatus(message.deliveryStatus) ? message.deliveryStatus : null
  const failed = status === 'failed'
  const label = note
    ? chat.note
    : kind === 'template'
      ? chat.template
      : message.sender === 'ai'
        ? chat.aiAuthor
        : null
  const words = [
    label,
    clock(message.createdAt),
    status ? chat.delivery[status] : seen ? chat.seen : null,
  ]
  const url = kind === 'image' && typeof payload?.url === 'string' ? payload.url : null
  const code = kind === 'discount' && typeof payload?.discountId === 'string' ? payload : null
  const discount = code ? cards.discounts[String(code.discountId)] : undefined
  const reason = whatsappSendErrorOf(payload)?.message || chat.unknownReason

  const meta = (
    <>
      <Text className={`font-body text-mini ${failed ? 'text-bad' : 'text-muted'}`}>
        {words.filter(Boolean).join(' · ')}
      </Text>
      {failed ? (
        <Text className="text-right font-body text-mini text-bad">
          {fill(chat.failedReason, { reason })}
        </Text>
      ) : null}
      {failed && body && onWriteAgain ? (
        <PressScale accessibilityRole="button" hitSlop={10} onPress={() => onWriteAgain(body)}>
          <Text className="py-1 font-body-semibold text-small text-ink">{chat.writeAgain}</Text>
        </PressScale>
      ) : null}
    </>
  )

  return (
    <Bubble side={note ? 'note' : them ? 'them' : 'us'} body={body} meta={meta} fresh={fresh}>
      {url ? (
        <Image
          source={{ uri: photoUrl(url) }}
          accessibilityLabel={chat.image}
          contentFit="cover"
          transition={150}
          style={PICTURE}
        />
      ) : null}
      {kind === 'product'
        ? productIdsOf(payload).map((id) => {
            const p = cards.products[id]
            return (
              <View key={id} className="flex-row items-center gap-3 rounded-field bg-surface p-2">
                <ProductThumb uri={p?.imageUrl} />
                <View className="min-w-0 flex-shrink gap-0.5 pr-2">
                  <Text numberOfLines={2} className="font-body-semibold text-note text-ink">
                    {p?.title ?? chat.productGone}
                  </Text>
                  {p && p.minPricePaise !== null ? (
                    <Text className="font-body text-small text-muted">
                      {money(p.minPricePaise)}
                    </Text>
                  ) : null}
                </View>
              </View>
            )
          })
        : null}
      {code ? (
        <View className="rounded-field bg-surface px-4 py-3">
          <Text className="font-body-semibold text-row text-ink">
            {discount?.code ?? String(code.code ?? '')}
          </Text>
          <Text className="font-body text-small text-muted">
            {discount?.title ?? chat.discount}
          </Text>
        </View>
      ) : null}
    </Bubble>
  )
}
