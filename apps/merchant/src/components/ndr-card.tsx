import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { CircleAlert } from 'lucide-react-native'
import { useState } from 'react'
import { Linking, Text, View } from 'react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useOnce } from '@/hooks/use-once'
import { refreshShipping } from '@/hooks/use-ship'
import { useTheme } from '@/hooks/use-theme'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { NdrItem } from '@/lib/shipment-types'
import { ICON_STROKE } from '@/lib/theme'
import ConfirmSheet from './confirm-sheet'
import PillButton from './pill-button'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type NdrCardProps = {
  item: NdrItem
  /** The member may answer the courier; without it only Call is left. */
  canAct: boolean
  /** The words on the red tab; "Failed delivery" when left out. */
  edge?: string
}

/** A failed delivery: why, whose it is, and what the courier can be told to do next. */
export default function NdrCard({ item, canAct, edge }: NdrCardProps) {
  // Hooks
  const all = useCopy(shipmentsCopy, shipmentsHi)
  const { colors } = useTheme()
  const router = useRouter()
  const client = useQueryClient()
  const { busy, run } = useOnce()
  const [asking, setAsking] = useState<'reattempt' | 'sendBack' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)

  // Event handlers
  const handleOpen = () => router.push({ pathname: '/order/[id]', params: { id: item.orderId } })
  const handleCall = () => {
    if (item.phone) Linking.openURL(`tel:${item.phone}`)
  }
  const handleAsk = (what: 'reattempt' | 'sendBack') => () => {
    setError(null)
    setStuck(false)
    setAsking(what)
  }
  const handleConfirm = () =>
    run(async () => {
      setError(null)
      try {
        if (asking === 'reattempt')
          await api.shipments.ndrAction({ shipmentId: item.id, action: 'reattempt' })
        // Delhivery returns a parcel through a cancel after pickup, not its failed-delivery call.
        else if (item.sendBack === 'rto') await api.orders.sendBackShipment({ shipmentId: item.id })
        else await api.shipments.ndrAction({ shipmentId: item.id, action: 'rto' })
        setAsking(null)
      } catch (err) {
        const queued = isQueued(err)
        const unsure = !queued && isUnsure(err)
        setStuck(queued || unsure)
        setError(
          queued ? all.actions.queued : unsure ? copy.unsure : (errorMessage(err) ?? copy.failed),
        )
      }
      await refreshShipping(client).catch(() => undefined)
    })

  // Render logic
  const copy = all.ndr
  const name = item.customerName ?? all.guest
  const courier = item.providerLabel
  const back = asking === 'sendBack'
  const words = { courier, name, n: item.orderNumber }
  const acts = canAct && (item.canReattempt || item.sendBack !== null)

  return (
    <TrayCard gapClass="gap-3.5" edge={edge ?? copy.edge} edgeTone="bad">
      <PressScale
        scale={CARD_PRESS_SCALE}
        accessibilityRole="button"
        onPress={handleOpen}
        className="flex-row gap-3 pt-1"
      >
        <View className="size-10 items-center justify-center rounded-icon bg-bad-soft">
          <CircleAlert size={19} color={colors['bad-ink']} strokeWidth={ICON_STROKE} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={2} className="font-body-semibold text-row tracking-name text-ink">
            {item.reason ?? copy.noReason}
          </Text>
          <Text numberOfLines={1} className="font-body text-small text-muted">
            {[`#${item.orderNumber}`, name, item.city].filter(Boolean).join(' · ')}
          </Text>
          <Text numberOfLines={1} className="font-body-medium text-small text-bad">
            {[courier, item.raisedAt ? fill(copy.raised, { date: shortDate(item.raisedAt) }) : null]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      </PressScale>
      <View className="flex-row flex-wrap gap-2">
        {canAct && item.canReattempt ? (
          <PillButton
            label={copy.reattempt}
            tone="strong"
            size="small"
            haptic
            onPress={handleAsk('reattempt')}
          />
        ) : null}
        {item.phone ? (
          <PillButton label={copy.call} tone="light" size="small" onPress={handleCall} />
        ) : null}
        {canAct && item.sendBack ? (
          <PillButton
            label={copy.sendBack}
            tone="danger"
            size="small"
            onPress={handleAsk('sendBack')}
          />
        ) : null}
      </View>
      {canAct && !acts ? (
        <Text className="font-body text-small text-muted">{fill(copy.noActions, { courier })}</Text>
      ) : null}
      <ConfirmSheet
        open={asking !== null}
        danger={back}
        title={back ? copy.sendBackTitle : copy.reattemptTitle}
        body={fill(back ? copy.sendBackBody : copy.reattemptBody, words)}
        confirmLabel={back ? copy.sendBackAction : copy.reattemptAction}
        cancelLabel={back ? copy.keep : undefined}
        disabled={stuck}
        busy={busy}
        error={error}
        onConfirm={handleConfirm}
        onClose={() => setAsking(null)}
      />
    </TrayCard>
  )
}
