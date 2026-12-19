import { View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useTheme } from '@/hooks/use-theme'

/** The page fading out behind the floating tab bar, so rows never run into it (Figma V2). */
export default function BottomFade() {
  // Hooks
  const { colors } = useTheme()

  return (
    <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-32">
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="page-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.canvas} stopOpacity="0" />
            <Stop offset="0.6" stopColor={colors.canvas} stopOpacity="0.9" />
            <Stop offset="1" stopColor={colors.canvas} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#page-fade)" />
      </Svg>
    </View>
  )
}
