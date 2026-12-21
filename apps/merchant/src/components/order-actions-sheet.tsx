import {
  FULFILLMENT_HOLD_REASONS,
  type FulfillmentHoldReason,
} from '@commerce/core/order-edit-rules'
import { useQueryClient } from '@tanstack/react-query'
import {
  CircleCheck,
  CirclePause,
  CirclePlay,
  type LucideIcon,
  PackageX,
  Truck,
  Undo2,
  Wallet,
} from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useOnce } from '@/hooks/use-once'
import { refreshShipping } from '@/hooks/use-ship'
import { useParcelPickup } from '@/hooks/use-shipments'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { afterSheet } from '@/lib/motion'
import type { OrderAction } from '@/lib/order-actions'
import type { PickupGroup } from '@/lib/shipment-types'
import type { OrderDetail } from '@/lib/types'
import BottomSheet from './bottom-sheet'
import ConfirmPanel from './confirm-panel'
import type { HeaderMenuItem } from './header-menu'
import MenuItem from './menu-item'
import PickupPanel from './pickup-panel'
import PillButton from './pill-button'
import SegmentedTabs from './segmented-tabs'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type OrderActionsSheetProps = {
  order: OrderDetail
  /** What can be done to the order now, by its state and the member's role. */
  actions: OrderAction[]
  /** Ways to somewhere else (customer, browser); they change nothing. */
  links: HeaderMenuItem[]
  /** Opens the refund page; left out when there is nothing to refund or the role may not. */
  onRefund?: () => void
  open: boolean
  onClose: () => void
}

const ICON: Record<OrderAction, LucideIcon> = {
  confirmCod: CircleCheck,
  pickup: Truck,
  hold: CirclePause,
  release: CirclePlay,
  cancelShipment: PackageX,
  sendBack: Undo2,
}
const RED: ReadonlySet<OrderAction> = new Set(['cancelShipment', 'sendBack'])

/**
 * The order's "…" menu: only what can be done now. Each choice turns the same sheet into its own
 * confirm, so nothing happens on the first tap.
 */
export default function OrderActionsSheet({
  order,
  actions,
  links,
  onRefund,
  open,
  onClose,
}: OrderActionsSheetProps) {
  // Hooks
  const all = useCopy(shipmentsCopy, shipmentsHi)
  const client = useQueryClient()
  const { busy, run } = useOnce()
  const [step, setStep] = useState<OrderAction | null>(null)
  const [reason, setReason] = useState<FulfillmentHoldReason>('awaiting_stock')
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)
  const [asking, setAsking] = useState(false)
  const pickup = useParcelPickup(order.shipment?.id ?? null, open && step === 'pickup')
  const [group, setGroup] = useState<PickupGroup | null>(null)

  // Event handlers
  const handleClose = () => {
    setStep(null)
    setError(null)
    setStuck(false)
    setGroup(null)
    onClose()
  }
  const handleLink = (onPress: () => void) => () => {
    handleClose()
    afterSheet(onPress)
  }
  const handleRun = (call: () => Promise<unknown>) => () =>
    run(async () => {
      setError(null)
      try {
        await call()
        handleClose()
      } catch (err) {
        const queued = isQueued(err)
        const unsure = !queued && isUnsure(err)
        setStuck(queued || unsure)
        setError(queued ? copy.queued : unsure ? copy.unsure : (errorMessage(err) ?? copy.failed))
      }
      await refreshShipping(client).catch(() => undefined)
    })

  // Render logic
  const copy = all.actions
  const courier = order.shipment?.serviceLabel ?? order.shipment?.providerLabel ?? ''
  const shared = { busy, error, disabled: stuck, onClose: handleClose }
  const id = order.shipment?.id ?? ''
  // Kept as first read: booking the pickup takes the parcel off the list this came from.
  if (step === 'pickup' && !group && pickup.data && !pickup.isFetching) setGroup(pickup.data)

  return (
    <BottomSheet open={open} busy={busy || asking} onClose={handleClose}>
      {step === null ? (
        <>
          <Text
            accessibilityRole="header"
            className="px-1 font-body-semibold text-page tracking-name text-ink"
          >
            {fill(copy.title, { n: order.number })}
          </Text>
          {actions.length > 0 || onRefund ? (
            <TrayCard inset="list">
              {actions.map((action) => (
                <MenuItem
                  key={action}
                  icon={ICON[action]}
                  label={copy[action]}
                  red={RED.has(action)}
                  onPress={() => setStep(action)}
                />
              ))}
              {onRefund ? (
                <MenuItem icon={Wallet} label={copy.refund} red onPress={handleLink(onRefund)} />
              ) : null}
            </TrayCard>
          ) : null}
          {links.length > 0 ? (
            <TrayCard inset="list">
              {links.map((l) => (
                <MenuItem
                  key={l.key}
                  icon={l.icon}
                  label={l.label}
                  onPress={handleLink(l.onPress)}
                />
              ))}
            </TrayCard>
          ) : null}
          <PillButton label={copy.close} tone="light" onPress={handleClose} />
        </>
      ) : null}
      {step === 'confirmCod' ? (
        <ConfirmPanel
          {...shared}
          title={copy.confirmCodTitle}
          body={fill(copy.confirmCodBody, { n: order.number })}
          confirmLabel={copy.confirmCod}
          onConfirm={handleRun(() => api.codRto.markConfirmed({ orderId: order.id }))}
        />
      ) : null}
      {step === 'hold' ? (
        <ConfirmPanel
          {...shared}
          title={copy.hold}
          body={copy.holdBody}
          confirmLabel={copy.hold}
          onConfirm={handleRun(() => api.orders.holdFulfillment({ orderId: order.id, reason }))}
        >
          <SegmentedTabs
            options={FULFILLMENT_HOLD_REASONS.map((value) => ({
              value,
              label: copy.reasons[value],
            }))}
            value={reason}
            onChange={setReason}
          />
        </ConfirmPanel>
      ) : null}
      {step === 'release' ? (
        <ConfirmPanel
          {...shared}
          title={copy.releaseTitle}
          body={copy.releaseBody}
          confirmLabel={copy.release}
          onConfirm={handleRun(() => api.orders.releaseFulfillment({ orderId: order.id }))}
        />
      ) : null}
      {step === 'cancelShipment' ? (
        <ConfirmPanel
          {...shared}
          danger
          title={copy.cancelTitle}
          body={fill(copy.cancelBody, { courier, awb: order.shipment?.waybill ?? '' })}
          confirmLabel={copy.cancelShipment}
          cancelLabel={copy.keep}
          onConfirm={handleRun(() => api.orders.cancelShipment({ shipmentId: id }))}
        />
      ) : null}
      {step === 'sendBack' ? (
        <ConfirmPanel
          {...shared}
          danger
          title={copy.sendBackTitle}
          body={fill(copy.sendBackBody, { courier })}
          confirmLabel={copy.sendBack}
          onConfirm={handleRun(() => api.orders.sendBackShipment({ shipmentId: id }))}
        />
      ) : null}
      {step === 'pickup' ? (
        group ? (
          <PickupPanel group={group} shipmentIds={[id]} onBusy={setAsking} onClose={handleClose} />
        ) : pickup.isFetching ? (
          <View className="gap-3 px-1">
            <SkeletonBlock className="h-6 w-1/2 rounded-full" />
            <SkeletonBlock className="h-11 w-full rounded-full" />
          </View>
        ) : (
          <>
            <Text className="px-1 font-body text-body text-muted">
              {pickup.isError ? (errorMessage(pickup.error) ?? copy.failed) : all.pickup.none}
            </Text>
            <PillButton label={copy.close} tone="light" onPress={handleClose} />
          </>
        )
      ) : null}
    </BottomSheet>
  )
}
