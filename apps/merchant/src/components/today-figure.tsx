import { Text } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { pillShadow } from '@/lib/theme'
import AnimatedNumber from './animated-number'
import PressScale from './press-scale'
import SkeletonBlock from './skeleton-block'

type TodayFigureProps = {
  value: number | undefined
  label: string
  format: (value: number) => string
  /** Its line is in the graph now. */
  on: boolean
  hint: string
  onPress: () => void
}

const GROW = { flex: 1 } as const
/** Up to a 2.75rem touch target, inside the tray around it. */
const HIT = { top: 5, bottom: 5 }

/** One number under today's sales (Figma V3): a tap draws it in the graph, another puts sales back. */
export default function TodayFigure({ value, label, format, on, hint, onPress }: TodayFigureProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      haptic
      boxStyle={GROW}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={value === undefined ? label : `${format(value)} ${label}`}
      accessibilityHint={hint}
      disabled={value === undefined}
      hitSlop={HIT}
      onPress={onPress}
      style={pillShadow(colors)}
      className={`min-h-[2.125rem] flex-row items-center justify-center gap-[0.3125rem] rounded-full px-2 ${on ? 'bg-strong' : 'bg-surface'}`}
    >
      {value === undefined ? (
        <SkeletonBlock className="h-3 w-3/4 rounded-full" />
      ) : (
        <>
          <AnimatedNumber
            value={value}
            format={format}
            className={`font-body-semibold text-note ${on ? 'text-on-strong' : 'text-ink'}`}
          />
          <Text
            numberOfLines={1}
            className={`flex-shrink font-body text-small ${on ? 'text-on-strong' : 'text-muted'}`}
          >
            {label}
          </Text>
        </>
      )}
    </PressScale>
  )
}
