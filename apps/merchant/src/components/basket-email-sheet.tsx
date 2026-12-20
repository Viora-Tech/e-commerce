import { useState } from 'react'
import { Text, View } from 'react-native'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useOnce } from '@/hooks/use-once'
import { refreshUnfinished, useRecoveryPreview } from '@/hooks/use-unfinished'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { tapHaptic } from '@/lib/motion'
import { agoWords, type BasketDetail } from '@/lib/unfinished'
import ConfirmSheet from './confirm-sheet'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type BasketEmailSheetProps = {
  basket: BasketDetail
  email: string
  name: string
  open: boolean
  onClose: () => void
  onSent: () => void
}

/**
 * The shop's own reminder email, after a look at who gets it. The server sends it to a basket
 * once, so a second try can never reach the customer twice.
 */
export default function BasketEmailSheet({
  basket,
  email,
  name,
  open,
  onClose,
  onSent,
}: BasketEmailSheetProps) {
  // Hooks
  const all = useCopy(unfinishedCopy, unfinishedHi)
  const preview = useRecoveryPreview(basket.id, open)
  const { busy, run } = useOnce()
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)

  // Event handlers
  const handleClose = () => {
    setError(null)
    setStuck(false)
    onClose()
  }
  const handleSend = () =>
    run(async () => {
      setError(null)
      try {
        const r = await api.orders.sendRecovery({ cartId: basket.id })
        if (r.sent > 0) {
          tapHaptic()
          onSent()
          handleClose()
        } else {
          setError(r.results.find((x) => x.error)?.error ?? copy.notSent)
        }
      } catch (err) {
        const queued = isQueued(err)
        const unsure = !queued && isUnsure(err)
        setStuck(queued || unsure)
        setError(
          queued
            ? copy.queued
            : unsure
              ? copy.unsure
              : // Its words for "already sent" are about settings, which would send them astray.
                last && (err as { code?: unknown }).code === 'PRECONDITION_FAILED'
                ? copy.onceOnly
                : (errorMessage(err) ?? copy.failed),
        )
      }
      await refreshUnfinished().catch(() => undefined)
    })

  // Render logic
  const { emailSheet: copy, ago } = all
  const last = basket.reminders.find((r) => r.status === 'sent')
  const p = preview.data
  const lines = [
    fill(copy.body, { email }),
    // Set only when the shop has WhatsApp connected.
    p?.whatsapp && basket.phone ? copy.alsoWhatsapp : null,
    last ? fill(copy.again, { when: agoWords(last.at, ago) }) : null,
  ]

  return (
    <ConfirmSheet
      open={open}
      title={fill(copy.title, { name })}
      body={lines.filter(Boolean).join(' ')}
      confirmLabel={copy.confirm}
      disabled={stuck || !p}
      busy={busy}
      error={error ?? (preview.isError ? (errorMessage(preview.error) ?? copy.failed) : null)}
      onConfirm={handleSend}
      onClose={handleClose}
    >
      {p ? (
        <TrayCard gapClass="gap-1">
          <Text className="font-body text-small text-muted">{copy.subject}</Text>
          <Text className="font-body-medium text-body text-ink">{p.subject}</Text>
        </TrayCard>
      ) : preview.isError ? null : (
        <View className="px-1">
          <SkeletonBlock className="h-11 w-full rounded-tile" />
        </View>
      )}
    </ConfirmSheet>
  )
}
