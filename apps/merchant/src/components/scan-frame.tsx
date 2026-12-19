import { View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useTheme } from '@/hooks/use-theme'

/** The four corners and the line of Figma "Scan frame" (1362:1149). */
const CORNERS =
  'M2 34V18C2 13.7565 3.68571 9.68687 6.68629 6.68629C9.68687 3.68571 13.7565 2 18 2H34M236 2H252C256.243 2 260.313 3.68571 263.314 6.68629C266.314 9.68687 268 13.7565 268 18V34M268 136V152C268 156.243 266.314 160.313 263.314 163.314C260.313 166.314 256.243 168 252 168H236M34 168H18C13.7565 168 9.68687 166.314 6.68629 163.314C3.68571 160.313 2 156.243 2 152V136'
const LINE = 'M20 85H250'

/** Where to hold the label. The camera reads the whole picture; this only helps to aim. */
export default function ScanFrame() {
  // Hooks
  const { colors } = useTheme()

  return (
    <View className="h-[10.625rem] w-[16.875rem]" accessibilityElementsHidden>
      <Svg width="100%" height="100%" viewBox="0 0 270 170" fill="none">
        <Path d={CORNERS} stroke={colors['on-night']} strokeWidth={3.5} strokeLinecap="round" />
        <Path d={LINE} stroke={colors['on-night']} strokeWidth={2} strokeLinecap="round" />
      </Svg>
    </View>
  )
}
