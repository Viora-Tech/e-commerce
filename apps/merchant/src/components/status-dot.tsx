import { Text, View } from 'react-native'
import type { Tone } from '@/lib/order-status'

type StatusDotProps = { tone: Tone; label: string }

const DOT: Record<Tone, string> = {
  ok: 'bg-dot-ok',
  warn: 'bg-dot-warn',
  idle: 'bg-dot-idle',
  bad: 'bg-dot-bad',
}

/** A coloured dot with its word, so the status never rests on colour alone (Figma P2/P3). */
export default function StatusDot({ tone, label }: StatusDotProps) {
  return (
    <View className="flex-row items-center gap-1.5">
      <View className={`size-1.5 rounded-full ${DOT[tone]}`} />
      <Text numberOfLines={1} className="font-body-medium text-small text-muted">
        {label}
      </Text>
    </View>
  )
}
