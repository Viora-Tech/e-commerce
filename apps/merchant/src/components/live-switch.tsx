import { Switch } from 'react-native'
import { useTheme } from '@/hooks/use-theme'

type LiveSwitchProps = { label: string; value: boolean; onChange: (value: boolean) => void }

/** A bare on/off switch in the accent colour, for a row that says in words what it does. */
export default function LiveSwitch({ label, value, onChange }: LiveSwitchProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ false: colors['switch-off'], true: colors.accent }}
      thumbColor={value ? colors['on-accent'] : colors['bar-pill']}
      ios_backgroundColor={colors['switch-off']}
    />
  )
}
