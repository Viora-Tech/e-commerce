import { Switch, Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'

type SwitchRowProps = {
  label: string
  body: string
  value: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}

/** One labelled switch: the accent when on, with a knob that reads on it. */
export default function SwitchRow({
  label,
  body,
  value,
  disabled = false,
  onChange,
}: SwitchRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View className={`flex-row items-center gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body-medium text-row text-ink">{label}</Text>
        <Text className="font-body text-note text-muted">{body}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: colors['switch-off'], true: colors.accent }}
        thumbColor={value ? colors['on-accent'] : colors['bar-pill']}
        ios_backgroundColor={colors['switch-off']}
      />
    </View>
  )
}
