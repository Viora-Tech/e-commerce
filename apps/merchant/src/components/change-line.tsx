import { Text, View } from 'react-native'

type ChangeLineProps = {
  /** What it belongs to: "Black", "All variants". */
  name: string
  /** "Selling price", "Stock". */
  what: string
  /** "₹4,499 → ₹4,299". */
  change: string
}

/** One line of "Save these changes?": whose value, which one, and before → after. */
export default function ChangeLine({ name, what, change }: ChangeLineProps) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="font-body-medium text-body text-ink">
          {name}
        </Text>
        <Text className="font-body text-small text-muted">{what}</Text>
      </View>
      <Text className="font-body-semibold text-body text-ink">{change}</Text>
    </View>
  )
}
