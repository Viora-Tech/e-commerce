import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { EASE_OUT, ENTER_MS } from '@/lib/motion'

type BubbleProps = {
  /** `them` is the shopper on the left, `us` the store on the right, `note` a staff-only note. */
  side: 'them' | 'us' | 'note'
  body?: string
  /** A picture or card above the words. */
  children?: ReactNode
  /** The line under it: time, Sent or Read, what went wrong. */
  meta?: ReactNode
  /** Just arrived: slides in. */
  fresh?: boolean
}

const BOX = {
  them: 'self-start rounded-bl-md bg-surface',
  us: 'self-end rounded-br-md bg-strong',
  note: 'self-end rounded-br-md border border-dashed border-line bg-warn-soft',
} as const
const WORD = { them: 'text-ink', us: 'text-on-strong', note: 'text-warn-ink' } as const

const ENTER = FadeInDown.duration(ENTER_MS).easing(EASE_OUT)

/** One speech bubble of the chat (Figma V2): white on the left, dark on the right. */
export default function Bubble({ side, body, children, meta, fresh = false }: BubbleProps) {
  return (
    <Animated.View entering={fresh ? ENTER : undefined}>
      <View className={`max-w-[82%] gap-1 ${side === 'them' ? 'self-start' : 'self-end'}`}>
        {children}
        {body ? (
          <View className={`rounded-[1.375rem] px-4 py-2.5 ${BOX[side]}`}>
            <Text selectable className={`font-body text-row ${WORD[side]}`}>
              {body}
            </Text>
          </View>
        ) : null}
        {meta ? (
          <View className={`px-1.5 ${side === 'them' ? 'items-start' : 'items-end'}`}>{meta}</View>
        ) : null}
      </View>
    </Animated.View>
  )
}
