import { Text, View } from 'react-native'
import { QUANTITY_MAX } from '@/lib/draft-form'
import StepButton from './step-button'

type QuantityPillProps = {
  quantity: number
  plusLabel: string
  minusLabel: string
  onChange: (quantity: number) => void
}

/** Minus, the count and plus in a grey pill (Figma V2 New order). Minus at 1 takes the item off. */
export default function QuantityPill({
  quantity,
  plusLabel,
  minusLabel,
  onChange,
}: QuantityPillProps) {
  return (
    <View className="flex-row items-center gap-1 rounded-full bg-chip p-1">
      <StepButton kind="minus" label={minusLabel} onPress={() => onChange(quantity - 1)} />
      <Text
        accessibilityLiveRegion="polite"
        className="min-w-6 text-center font-body-semibold text-body text-ink"
      >
        {quantity}
      </Text>
      <StepButton
        kind="plus"
        label={plusLabel}
        disabled={quantity >= QUANTITY_MAX}
        onPress={() => onChange(quantity + 1)}
      />
    </View>
  )
}
