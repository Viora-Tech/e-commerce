import { Text, View } from 'react-native'
import type { Tone } from '@/lib/order-status'

type StatusChipProps = {
  tone: Tone
  label: string
  /** The coloured dot before the word; off for plain facts such as "2 items". */
  dot?: boolean
}

const BOX: Record<Tone, string> = {
  ok: 'bg-ok-soft',
  warn: 'bg-warn-soft',
  idle: 'bg-idle-soft',
  bad: 'bg-bad-soft',
  info: 'bg-info-soft',
}
const WORD: Record<Tone, string> = {
  ok: 'text-ok-ink',
  warn: 'text-warn-ink',
  idle: 'text-idle-ink',
  bad: 'text-bad-ink',
  info: 'text-info-ink',
}
const DOT: Record<Tone, string> = {
  ok: 'bg-dot-ok',
  warn: 'bg-dot-warn',
  idle: 'bg-dot-idle',
  bad: 'bg-dot-bad',
  info: 'bg-dot-info',
}

/**
 * A tinted chip with its word, so the status never rests on colour alone (Figma V2 chips). The
 * word is semibold, after the owner's bold badge look (17 Dec 2026).
 */
export default function StatusChip({ tone, label, dot = true }: StatusChipProps) {
  return (
    <View
      className={`flex-row items-center gap-[0.3125rem] rounded-full px-[0.5625rem] py-1 ${BOX[tone]}`}
    >
      {dot ? <View className={`size-1.5 rounded-full ${DOT[tone]}`} /> : null}
      <Text numberOfLines={1} className={`font-body-semibold text-mini ${WORD[tone]}`}>
        {label}
      </Text>
    </View>
  )
}
