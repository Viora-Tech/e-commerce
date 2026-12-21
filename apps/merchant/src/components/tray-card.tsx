import type { ReactNode } from 'react'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { cardShadow } from '@/lib/theme'
import EdgeLabel from './edge-label'

type TrayCardProps = {
  children: ReactNode
  /** Inner padding: `list` for rows that bring their own (0.375rem), `choices` for
   * fields and choices (0.75rem), `content` for text (1.125rem). */
  inset?: 'list' | 'choices' | 'content' | 'hero'
  /** Gap between the inner card's children. */
  gapClass?: string
  /** `night` is the black card (next step, store, alert preview). */
  tone?: 'surface' | 'night'
  /** Words on the card's top edge, e.g. "Ready to ship". */
  edge?: string
  /** `bad` paints the edge label red: something went wrong (a failed delivery). */
  edgeTone?: 'bad'
  /** A quiet line in the tray under the card, e.g. the delivery option. */
  strip?: ReactNode
}

const INSET = { list: 'p-1.5', choices: 'p-3', content: 'p-[1.125rem]', hero: 'p-5' } as const

/**
 * The card of the V2 set: a card with a soft shadow inside a faint tray. With `edge` and `strip`
 * it is the hero card of Home, the order page and the Store tab.
 */
export default function TrayCard({
  children,
  inset = 'content',
  gapClass = '',
  tone = 'surface',
  edge,
  edgeTone,
  strip,
}: TrayCardProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View className="rounded-tray bg-tray p-[0.3125rem]">
      <View
        style={cardShadow(colors)}
        className={`rounded-card ${tone === 'night' ? 'bg-night' : 'bg-surface'} ${INSET[inset]} ${gapClass}`}
      >
        {children}
      </View>
      {strip ? (
        <View className="min-h-11 flex-row items-center px-4 pb-2 pt-2.5">{strip}</View>
      ) : null}
      {edge ? <EdgeLabel tone={edgeTone ?? tone}>{edge}</EdgeLabel> : null}
    </View>
  )
}
