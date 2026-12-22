import { Text, View } from 'react-native'
import { TABULAR } from '@/lib/theme'

type StatStripProps = { stats: { key: string; value: string; label: string }[] }

/** The numbers in the tray under a hero card, e.g. "2,140 total" (Figma V2). */
export default function StatStrip({ stats }: StatStripProps) {
  return (
    <View className="flex-1 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {stats.map((s) => (
        <View key={s.key} className="flex-row items-baseline gap-1.5">
          <Text style={TABULAR} className="font-body-semibold text-row text-ink">
            {s.value}
          </Text>
          <Text className="font-body text-small text-muted">{s.label}</Text>
        </View>
      ))}
    </View>
  )
}
