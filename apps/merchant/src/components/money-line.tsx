import { Text, View } from 'react-native'
import { TABULAR } from '@/lib/theme'

type MoneyLineProps = { label: string; value: string; strong?: boolean }

/** "Subtotal ........ ₹4,499" in the order card (Figma V2). */
export default function MoneyLine({ label, value, strong = false }: MoneyLineProps) {
  return (
    <View className="flex-row items-baseline gap-3">
      <Text
        numberOfLines={1}
        className={`min-w-0 flex-1 ${strong ? 'font-body-semibold text-row text-ink' : 'font-body text-body text-muted'}`}
      >
        {label}
      </Text>
      <Text
        style={TABULAR}
        className={
          strong
            ? 'font-body-semibold text-stat tracking-name text-ink'
            : 'font-body text-body text-ink'
        }
      >
        {value}
      </Text>
    </View>
  )
}
