import { Check } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'

type TickBoxProps = { on: boolean }

/** The square tick at the start of a row (Figma V2 Refund). The row itself is the button. */
export default function TickBox({ on }: TickBoxProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View
      className={`size-6 items-center justify-center rounded-[0.4375rem] border-[0.09375rem] ${on ? 'border-strong bg-strong' : 'border-faint bg-surface'}`}
    >
      {on ? <Check size={15} color={colors['on-strong']} strokeWidth={2.5} /> : null}
    </View>
  )
}
