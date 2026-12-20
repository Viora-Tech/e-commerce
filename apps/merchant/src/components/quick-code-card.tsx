import { Clock } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { discountValue, QUICK_OFFERS, type QuickOffer, quickCode } from '@/lib/discount-words'
import { ICON_STROKE } from '@/lib/theme'
import ChoiceChips from './choice-chips'
import PillButton from './pill-button'
import QuickCodeSheet from './quick-code-sheet'
import TrayCard from './tray-card'

const OFFERS: QuickOffer[] = ['five', 'ten', 'rupees', 'shipping']

/** Quick code (Figma V2): pick what it gives, make a one-time code and share it. */
export default function QuickCodeCard() {
  // Hooks
  const { quick: copy, value } = useCopy(discountsCopy, discountsHi)
  const { colors } = useTheme()
  const [offer, setOffer] = useState<QuickOffer>('ten')
  const [asked, setAsked] = useState<{ code: string; at: Date } | null>(null)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleMake = () => {
    setAsked({ code: quickCode(), at: new Date() })
    setOpen(true)
  }

  return (
    <TrayCard
      inset="hero"
      gapClass="gap-3.5"
      edge={copy.eyebrow}
      strip={
        <View className="flex-row items-center gap-2">
          <Clock size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
          <Text className="font-body text-note text-ink">{copy.rule}</Text>
        </View>
      }
    >
      <Text className="pt-0.5 font-body text-body text-muted">{copy.body}</Text>
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-big tracking-title text-ink"
      >
        {discountValue(QUICK_OFFERS[offer], value)}
      </Text>
      <ChoiceChips
        label={copy.label}
        options={OFFERS.map((o) => ({ value: o, label: copy.options[o] }))}
        value={offer}
        onChange={setOffer}
      />
      <PillButton arrow label={copy.make} onPress={handleMake} />
      {asked ? (
        <QuickCodeSheet
          key={asked.code}
          offer={offer}
          code={asked.code}
          at={asked.at}
          open={open}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </TrayCard>
  )
}
