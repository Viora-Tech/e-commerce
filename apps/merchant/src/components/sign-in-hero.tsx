import { Text, View } from 'react-native'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import { useTheme } from '@/hooks/use-theme'
import { BRAND } from '@/lib/brand-mark'
import BrandMark from './brand-mark'
import SignInExample from './sign-in-example'

type SignInHeroProps = { title: string; body?: string; example?: boolean }

/** The black top of Log in (Figma V2): a soft glow, the Koomerce logo and the headline. */
export default function SignInHero({ title, body, example = false }: SignInHeroProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const glow = colors['night-accent']

  return (
    <View className="flex-1 justify-end overflow-hidden px-6 pb-8">
      <View pointerEvents="none" className="absolute inset-0">
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="glow" cx="100%" cy="0%" r="75%">
              <Stop offset="0" stopColor={glow} stopOpacity="0.28" />
              <Stop offset="1" stopColor={glow} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#glow)" />
        </Svg>
      </View>
      <View
        style={{ backgroundColor: BRAND.paper }}
        className="mb-6 size-[4.25rem] items-center justify-center rounded-[1.3125rem]"
      >
        <BrandMark height={42} color={BRAND.ink} />
      </View>
      <Text
        accessibilityRole="header"
        style={{ color: BRAND.paper }}
        className="font-body-semibold text-big leading-[2.875rem] tracking-title"
      >
        {title}
      </Text>
      {body ? (
        <Text style={{ color: BRAND.quiet }} className="mt-3 font-body text-row">
          {body}
        </Text>
      ) : null}
      {example ? <SignInExample /> : null}
    </View>
  )
}
