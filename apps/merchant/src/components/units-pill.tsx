import { Text, View } from 'react-native'
import CountInput from './count-input'
import StepButton from './step-button'

type UnitsPillProps = {
  units: number
  /** Under the number: "12 → 17 after saving". */
  sub: string
  words: { count: string; more: string; less: string }
  disabled?: boolean
  onChange: (units: number) => void
}

/** How many came in, stepped or typed (Figma V2 "Found", "Is it new stock?"). */
export default function UnitsPill({
  units,
  sub,
  words,
  disabled = false,
  onChange,
}: UnitsPillProps) {
  return (
    <View
      pointerEvents={disabled ? 'none' : 'auto'}
      className={`flex-row items-center justify-between rounded-full bg-chip p-1.5 ${disabled ? 'opacity-60' : ''}`}
    >
      <StepButton
        kind="minus"
        size="large"
        label={words.less}
        disabled={disabled || units <= 1}
        onPress={() => onChange(units - 1)}
      />
      <View className="min-w-0 flex-1 items-center">
        <View className="flex-row items-center">
          <Text className="font-body-semibold text-title tracking-title text-ink">+</Text>
          <CountInput
            label={words.count}
            value={units}
            emptyValue={0}
            onChange={onChange}
            className="min-w-8 p-0 font-body-semibold text-title tracking-title text-ink"
          />
        </View>
        <Text numberOfLines={1} className="font-body-medium text-small text-muted">
          {sub}
        </Text>
      </View>
      <StepButton
        kind="plus"
        size="large"
        label={words.more}
        disabled={disabled}
        onPress={() => onChange(units + 1)}
      />
    </View>
  )
}
