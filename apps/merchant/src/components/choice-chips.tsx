import { Text, View } from 'react-native'
import PressScale from './press-scale'

type ChoiceChipsProps<T extends string> = {
  label: string
  options: { value: T; label: string }[]
  value: T
  disabled?: boolean
  onChange: (value: T) => void
}

/** A question with a few short answers, one of them picked ("Why did the stock change?"). */
export default function ChoiceChips<T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: ChoiceChipsProps<T>) {
  return (
    <View className="gap-2">
      <Text className="font-body-medium text-note text-ink">{label}</Text>
      <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-1.5">
        {options.map((o) => {
          const on = o.value === value
          return (
            <PressScale
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled }}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              className={`min-h-11 items-center justify-center rounded-full px-3.5 ${on ? 'bg-strong' : 'bg-chip'}`}
            >
              <Text className={`font-body-medium text-note ${on ? 'text-on-strong' : 'text-ink'}`}>
                {o.label}
              </Text>
            </PressScale>
          )
        })}
      </View>
    </View>
  )
}
