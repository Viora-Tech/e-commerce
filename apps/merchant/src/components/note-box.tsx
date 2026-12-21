import { TriangleAlert } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'

type NoteBoxProps = { tone: 'bad' | 'warn'; children: string }

const BOX = { bad: 'bg-bad-soft', warn: 'bg-warn-soft' } as const
const WORD = { bad: 'text-bad-ink', warn: 'text-warn-ink' } as const

/** A tinted message inside a card: what went wrong, or what to know before going on. */
export default function NoteBox({ tone, children }: NoteBoxProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View
      accessible
      accessibilityRole={tone === 'bad' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      className={`flex-row gap-2.5 rounded-tile px-3.5 py-3 ${BOX[tone]}`}
    >
      <TriangleAlert size={18} color={colors[`${tone}-ink`]} strokeWidth={ICON_STROKE} />
      <Text className={`min-w-0 flex-1 font-body-medium text-note ${WORD[tone]}`}>{children}</Text>
    </View>
  )
}
