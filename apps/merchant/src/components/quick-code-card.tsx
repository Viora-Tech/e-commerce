import { useState } from 'react'
import { Text } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { useCopy } from '@/lib/copy'
import { type QuickOffer, quickCode } from '@/lib/discount-words'
import ChoiceChips from './choice-chips'
import Eyebrow from './eyebrow'
import PillButton from './pill-button'
import QuickCodeSheet from './quick-code-sheet'
import TrayCard from './tray-card'

const OFFERS: QuickOffer[] = ['five', 'ten', 'rupees', 'shipping']

/** Quick code (Figma V2): pick what it gives, make a one-time code and share it. */
export default function QuickCodeCard() {
  // Hooks
  const { quick: copy } = useCopy(discountsCopy, discountsHi)
  const [offer, setOffer] = useState<QuickOffer>('ten')
  const [asked, setAsked] = useState<{ code: string; at: Date } | null>(null)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleMake = () => {
    setAsked({ code: quickCode(), at: new Date() })
    setOpen(true)
  }

  return (
    <TrayCard gapClass="gap-3">
      <Eyebrow>{copy.eyebrow}</Eyebrow>
      <Text className="font-body text-note text-muted">{copy.body}</Text>
      <ChoiceChips
        label={copy.label}
        options={OFFERS.map((value) => ({ value, label: copy.options[value] }))}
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
