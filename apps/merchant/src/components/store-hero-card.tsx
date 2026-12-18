import { ArrowUpRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { colors, ICON_STROKE } from '@/lib/theme'

type StoreHeroCardProps = {
  name: string
  /** Under the name, e.g. "Online · Owner". */
  sub: string
  onPress?: () => void
}

/** The dark store card at the top of the Store tab (Figma P6); opens the store switcher. */
export default function StoreHeroCard({ name, sub, onPress }: StoreHeroCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3.5 rounded-night bg-night p-4 active:opacity-90"
    >
      <View className="size-12 items-center justify-center rounded-tile bg-white">
        <Text className="font-body-bold text-heading text-ink">
          {name.trim().slice(0, 1).toUpperCase() || 'K'}
        </Text>
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text numberOfLines={1} className="font-body-semibold text-stat text-white">
          {name}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <View className="size-1.5 rounded-full bg-dot-ok" />
          <Text numberOfLines={1} className="font-body text-small text-night-sub">
            {sub}
          </Text>
        </View>
      </View>
      <ArrowUpRight size={18} color={colors.white} strokeWidth={ICON_STROKE} />
    </Pressable>
  )
}
