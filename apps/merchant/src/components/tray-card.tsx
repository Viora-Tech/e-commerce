import type { ReactNode } from 'react'
import { View } from 'react-native'
import { cardShadow } from '@/lib/theme'

type TrayCardProps = {
  children: ReactNode
  /** Inner padding: `list` for rows that bring their own (0.375rem), `content` for text (1.125rem). */
  inset?: 'list' | 'content' | 'hero'
  /** Gap between the inner card's children. */
  gapClass?: string
}

const INSET = { list: 'p-1.5', content: 'p-[1.125rem]', hero: 'p-5' } as const

/** The double-bezel card: a white card with a soft shadow inside a faint tray (Figma P1–P20). */
export default function TrayCard({ children, inset = 'content', gapClass = '' }: TrayCardProps) {
  return (
    <View className="rounded-tray bg-tray p-[0.3125rem]">
      <View style={cardShadow} className={`rounded-card bg-white ${INSET[inset]} ${gapClass}`}>
        {children}
      </View>
    </View>
  )
}
