import { MessageCircle, Phone } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { searchHi } from '@/data/hi/search'
import { searchCopy } from '@/data/search'
import { openCall, openWhatsapp } from '@/lib/contact'
import { useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import IconButton from './icon-button'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type BestMatchCardProps = {
  /** An avatar, or the product's picture. */
  picture: ReactNode
  title: string
  sub: string
  /** A customer's number: adds the call and WhatsApp buttons. */
  phone?: string | null
  onPress: () => void
}

/** Grows to fill the card beside the buttons. */
const GROW = { flex: 1, minWidth: 0 } as const

/** The black card on top of the results (Figma V2 "Best match"). */
export default function BestMatchCard({ picture, title, sub, phone, onPress }: BestMatchCardProps) {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)

  return (
    <TrayCard tone="night" edge={copy.bestMatch}>
      <View className="flex-row items-center gap-2 pt-1">
        <PressScale
          scale={CARD_PRESS_SCALE}
          boxStyle={GROW}
          accessibilityRole="button"
          onPress={onPress}
          className="min-h-11 flex-row items-center gap-3"
        >
          {picture}
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              numberOfLines={1}
              className="font-body-semibold text-lead tracking-name text-on-night"
            >
              {title}
            </Text>
            <Text numberOfLines={1} className="font-body text-small text-night-muted">
              {sub}
            </Text>
          </View>
        </PressScale>
        {phone ? (
          <>
            <IconButton
              tone="card"
              icon={Phone}
              label={copy.call}
              onPress={() => openCall(phone, copy.noApp)}
            />
            <IconButton
              tone="card"
              icon={MessageCircle}
              label={copy.whatsapp}
              onPress={() => openWhatsapp(phone, copy.noApp)}
            />
          </>
        ) : null}
      </View>
    </TrayCard>
  )
}
