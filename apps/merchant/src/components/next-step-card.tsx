import { ArrowUpRight, Check } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type NextStepCardProps = {
  eyebrow: string
  title: string
  body: string
  onPress?: () => void
}

/** The black "Next step" card of Home (Figma V3), with its round go button; a tick when all is done. */
export default function NextStepCard({ eyebrow, title, body, onPress }: NextStepCardProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="active:opacity-90"
    >
      <TrayCard tone="night" edge={eyebrow}>
        <View className="flex-row items-center gap-3 py-1">
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-body-semibold text-stat tracking-name text-on-night">
              {title}
            </Text>
            <Text className="font-body text-small text-night-muted">{body}</Text>
          </View>
          {onPress ? (
            <View className="size-12 items-center justify-center rounded-full bg-night-accent">
              <ArrowUpRight size={20} color={colors['on-night-accent']} strokeWidth={ICON_STROKE} />
            </View>
          ) : (
            <View className="size-12 items-center justify-center rounded-full bg-night-line">
              <Check size={20} color={colors['on-night']} strokeWidth={ICON_STROKE} />
            </View>
          )}
        </View>
      </TrayCard>
    </PressScale>
  )
}
