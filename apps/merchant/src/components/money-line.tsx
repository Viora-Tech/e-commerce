import { Text, View } from 'react-native'

type MoneyLineProps = { label: string; value: string; strong?: boolean }

/** "Subtotal ........ ₹4,499" in the order card (Figma P3). */
export default function MoneyLine({ label, value, strong = false }: MoneyLineProps) {
  return (
    <View className="flex-row items-baseline gap-3">
      <Text
        numberOfLines={1}
        className={`min-w-0 flex-1 text-body ${strong ? 'font-body-medium text-ink' : 'font-body text-muted'}`}
      >
        {label}
      </Text>
      <Text
        className={
          strong ? 'font-body-semibold text-heading text-ink' : 'font-body text-body text-ink'
        }
      >
        {value}
      </Text>
    </View>
  )
}
