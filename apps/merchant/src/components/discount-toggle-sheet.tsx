import { useState } from 'react'
import { Alert } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { refreshDiscounts } from '@/hooks/use-discounts'
import { useOnce } from '@/hooks/use-once'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import type { DiscountItem } from '@/lib/discount-words'
import { shortDate } from '@/lib/format'
import { tapHaptic } from '@/lib/motion'
import { serverDate } from '@/lib/server-date'
import ConfirmSheet from './confirm-sheet'

type DiscountToggleSheetProps = { item: DiscountItem; open: boolean; onClose: () => void }

/** Turn a discount on or off: says what shoppers notice before anything is sent. */
export default function DiscountToggleSheet({ item: d, open, onClose }: DiscountToggleSheetProps) {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)
  const { busy, run } = useOnce()
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleClose = () => {
    setError(null)
    onClose()
  }
  const handleConfirm = () =>
    run(async () => {
      setError(null)
      const status = d.status === 'active' ? 'disabled' : 'active'
      try {
        await api.discounts.toggle({ id: d.id, status })
        tapHaptic()
      } catch (err) {
        if (!isQueued(err) && !isUnsure(err)) {
          setError(errorMessage(err) ?? copy.failed)
          return
        }
        Alert.alert(isQueued(err) ? copy.queued : copy.unsure)
      }
      handleClose()
      await refreshDiscounts().catch(() => undefined)
    })

  // Render logic
  const { toggle } = copy
  const turnOff = d.status === 'active'
  const now = Date.now()
  const ended = d.endsAt !== null && serverDate(d.endsAt).getTime() < now
  const later = d.startsAt !== null && serverDate(d.startsAt).getTime() > now
  const onBody = ended
    ? toggle.onEnded
    : later && d.startsAt
      ? fill(toggle.onLater, { when: shortDate(d.startsAt) })
      : toggle.onBody

  return (
    <ConfirmSheet
      open={open}
      danger={turnOff}
      title={fill(turnOff ? toggle.offTitle : toggle.onTitle, { name: d.code ?? d.title })}
      body={turnOff ? toggle.offBody : onBody}
      confirmLabel={turnOff ? toggle.off : toggle.on}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={handleClose}
    />
  )
}
