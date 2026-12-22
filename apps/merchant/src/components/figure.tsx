import { Text, View } from 'react-native'
import { TABULAR } from '@/lib/theme'

type FigureProps = { value: string; label: string }

/** A number with its word beside it, in a hero card's strip (Figma V2 "128 sold"). */
export default function Figure({ value, label }: FigureProps) {
  return (
    <View className="flex-row items-baseline gap-1">
      <Text style={TABULAR} className="font-body-semibold text-row text-ink">
        {value}
      </Text>
      <Text className="font-body text-small text-muted">{label}</Text>
    </View>
  )
}
