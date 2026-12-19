import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { pillShadow } from '@/lib/theme'

type EdgeLabelProps = {
  children: string
  /** `night` when the card under it is black, so the label never disappears into it; `bad` is red. */
  tone?: 'surface' | 'night' | 'bad'
}

const BOX = { surface: 'bg-accent', night: 'bg-night-accent', bad: 'bg-bad-soft' } as const
const WORD = {
  surface: 'text-on-accent',
  night: 'text-on-night-accent',
  bad: 'text-bad-ink',
} as const

/** The small accent label sitting on a card's top edge (Figma V2 "Ready to ship", "Next step"). */
export default function EdgeLabel({ children, tone = 'surface' }: EdgeLabelProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View
      pointerEvents="none"
      style={pillShadow(colors)}
      className={`absolute left-[1.625rem] top-[-0.5625rem] rounded-full px-2.5 py-1 ${BOX[tone]}`}
    >
      <Text
        numberOfLines={1}
        className={`font-body-semibold text-edge uppercase tracking-eyebrow ${WORD[tone]}`}
      >
        {children}
      </Text>
    </View>
  )
}
