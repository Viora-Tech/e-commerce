import { Pressable, Text, View } from 'react-native'
import { cardShadow } from '@/lib/theme'

type SegmentedTabsProps<T extends string> = {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}

/** The pill switch above a list (Figma P2: To ship · COD · Unpaid · All). */
export default function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: SegmentedTabsProps<T>) {
  return (
    <View accessibilityRole="tablist" className="flex-row gap-0.5 rounded-full bg-chip p-1">
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={on ? cardShadow : undefined}
            className={`flex-1 items-center rounded-full py-2 ${on ? 'bg-white' : ''}`}
          >
            <Text
              numberOfLines={1}
              className={`text-note ${on ? 'font-body-medium text-ink' : 'font-body text-muted'}`}
            >
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
