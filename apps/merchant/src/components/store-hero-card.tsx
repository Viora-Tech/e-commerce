import { ArrowUpRight, ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import StoreLogo from './store-logo'
import TrayCard from './tray-card'

type StoreHeroCardProps = {
  name: string
  logo: string | null
  /** On the card's edge, e.g. "Online". */
  edge: string
  /** Under the name, e.g. "Owner". */
  sub: string
  /** The line under the card: "Switch store" and how many there are. */
  switchLabel: string
  switchMeta: string
  onPress?: () => void
}

/** The black store card at the top of the Store tab (Figma V2); opens the store switcher. */
export default function StoreHeroCard({
  name,
  logo,
  edge,
  sub,
  switchLabel,
  switchMeta,
  onPress,
}: StoreHeroCardProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const strip = (
    <View className="flex-1 flex-row items-center gap-2">
      <Text className="min-w-0 flex-1 font-body-medium text-small text-ink">{switchLabel}</Text>
      <Text className="font-body text-small text-muted">{switchMeta}</Text>
      <ChevronRight size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
    </View>
  )

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onPress}
      className="active:opacity-90"
    >
      <TrayCard tone="night" edge={edge} strip={strip}>
        <View className="flex-row items-center gap-3.5 py-1">
          <StoreLogo name={name} logo={logo} onNight />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              numberOfLines={1}
              className="font-body-semibold text-name tracking-name text-on-night"
            >
              {name}
            </Text>
            <Text numberOfLines={1} className="font-body text-small text-night-muted">
              {sub}
            </Text>
          </View>
          <View className="size-10 items-center justify-center rounded-full bg-night-line">
            <ArrowUpRight size={18} color={colors['on-night']} strokeWidth={ICON_STROKE} />
          </View>
        </View>
      </TrayCard>
    </PressScale>
  )
}
