import { useState } from 'react'
import { Alert, Share } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { codeExists, refreshDiscounts } from '@/hooks/use-discounts'
import { useOnce } from '@/hooks/use-once'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { discountValue, QUICK_OFFERS, type QuickOffer, quickDiscount } from '@/lib/discount-words'
import { clock, shortDate } from '@/lib/format'
import { tapHaptic } from '@/lib/motion'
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

/**
 * Makes a one-time code, then offers to share it. After an unclear answer the code is looked up
 * in the store instead of being made a second time.
 */
export default function QuickCodeSheet({ offer, code, at, open, onClose }: QuickCodeSheetProps) {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)
  const { busy, run } = useOnce()
  const [step, setStep] = useState<'ask' | 'ready' | 'lost'>('ask')
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleMake = () =>
    run(async () => {
      setError(null)
      try {
        await api.discounts.create(quickDiscount(offer, code, at))
        setStep('ready')
        tapHaptic()
      } catch (err) {
        if (isQueued(err)) {
          onClose()
          Alert.alert(copy.queued)
          return
        }
        if (!isUnsure(err)) {
          const taken = (err as { code?: unknown }).code === 'CONFLICT'
          setError(taken ? copy.quick.taken : (errorMessage(err) ?? copy.failed))
          return
        }
        const made = await codeExists(code).catch(() => false)
        setStep(made ? 'ready' : 'lost')
        if (!made) setError(copy.quick.lost)
      }
      await refreshDiscounts().catch(() => undefined)
    })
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
