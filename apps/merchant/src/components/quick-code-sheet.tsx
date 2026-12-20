import { Share } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { useMakeCode } from '@/hooks/use-make-code'
import { fill, useCopy } from '@/lib/copy'
import { discountValue, QUICK_OFFERS, type QuickOffer, quickDiscount } from '@/lib/discount-words'
import { clock, shortDate } from '@/lib/format'
import ConfirmSheet from './confirm-sheet'

type QuickCodeSheetProps = {
  offer: QuickOffer
  code: string
  /** When it was asked for: the 24 hours run from here. */
  at: Date
  open: boolean
  onClose: () => void
}

/** The code, what it gives and when it ends, for the sheet and the shared message. */
function wordsOf(copy: typeof discountsCopy, offer: QuickOffer, code: string, at: Date) {
  const { endsAt } = quickDiscount(offer, code, at)
  return {
    code,
    value: discountValue(QUICK_OFFERS[offer], copy.value),
    when: `${shortDate(endsAt)}, ${clock(endsAt)}`,
  }
}

/** Makes a one-time code, then offers to share it. */
export default function QuickCodeSheet({ offer, code, at, open, onClose }: QuickCodeSheetProps) {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)
  const { busy, step, error, make } = useMakeCode(onClose)

  // Event handlers
  const handleMake = () => make({ ...quickDiscount(offer, code, at), code })
  const handleShare = () => {
    Share.share({ message: fill(copy.quick.message, wordsOf(copy, offer, code, at)) }).catch(
      () => undefined,
    )
  }

  // Render logic
  const { quick } = copy
  const words = wordsOf(copy, offer, code, at)
  const ready = step === 'ready'

  return (
    <ConfirmSheet
      open={open}
      title={fill(ready ? quick.readyTitle : quick.title, words)}
      body={fill(ready ? quick.readyBody : quick.confirmBody, words)}
      confirmLabel={ready ? quick.share : quick.confirm}
      cancelLabel={ready ? quick.done : undefined}
      disabled={step === 'lost'}
      busy={busy}
      error={error}
      onConfirm={ready ? handleShare : handleMake}
      onClose={onClose}
    />
  )
}
