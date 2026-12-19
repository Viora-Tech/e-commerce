import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { pillShadow } from '@/lib/theme'

type EdgeLabelProps = {
  children: string
  /** `night` when the card under it is black, so the label never disappears into it. */
  tone?: 'surface' | 'night'
}

/** The small accent label sitting on a card's top edge (Figma V2 "Ready to ship", "Next step"). */
export default function EdgeLabel({ children, tone = 'surface' }: EdgeLabelProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const night = tone === 'night'

  return (
    <View
      pointerEvents="none"
      style={pillShadow(colors)}
      className={`absolute left-[1.625rem] top-[-0.5625rem] rounded-full px-2.5 py-1 ${night ? 'bg-night-accent' : 'bg-accent'}`}
    >
      <Text
        numberOfLines={1}
        className={`font-body-semibold text-edge uppercase tracking-eyebrow ${night ? 'text-on-night-accent' : 'text-on-accent'}`}
      >
        {children}
      </Text>
    </View>
  )
}
