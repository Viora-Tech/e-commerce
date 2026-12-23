import { useLocalSearchParams, useRouter } from 'expo-router'
import { PackageX } from 'lucide-react-native'
import { useState } from 'react'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import OrderSkeleton from '@/components/order-skeleton'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import ShipBookedCard from '@/components/ship-booked-card'
import ShipForm from '@/components/ship-form'
import StaggerItem from '@/components/stagger-item'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { useCan, useMember } from '@/hooks/use-member'
import { useOrder } from '@/hooks/use-orders'
import { useShipDraft } from '@/hooks/use-ship'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { canCreateShipment } from '@/lib/order-actions'
import { openParcels } from '@/lib/ship-flow'
import type { BookedParcel } from '@/lib/shipment-types'
import { showSuccess } from '@/lib/success'

/** Create shipment for one order: package, courier, confirm, then the booked AWB. */
export default function ShipScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(shipCopy, shipHi)
  const router = useRouter()
  const member = useMember()
  const can = useCan()
  const order = useOrder(id)
  const draft = useShipDraft(id)
  const [booked, setBooked] = useState<{ parcel: BookedParcel; askedFor: string } | null>(null)

  // Event handlers
  const handleDone = () => {
    if (router.canGoBack()) router.back()
    else router.replace({ pathname: '/order/[id]', params: { id } })
  }
  const handleRetry = () => {
    for (const read of [order, draft, member]) if (read.isError) read.refetch()
  }

  // Render logic
  const toShip = draft.data?.orders[0]
  const failed = order.error ?? draft.error ?? member.error
  const ready = order.data && draft.data && toShip && member.data
  const blocked = !ready
    ? null
    : !can('orders.fulfil')
      ? copy.blocked.noPermission
      : toShip.blocked
        ? copy.blocked[toShip.blocked]
        : !canCreateShipment(order.data as NonNullable<typeof order.data>)
          ? copy.blocked.cannot
          : openParcels(toShip).length === 0
            ? copy.blocked.waiting
            : draft.data?.couriers.length === 0
              ? copy.noneConnected
              : null
  const courier = draft.data?.couriers.find((c) => c.id === booked?.parcel.provider)
  const header = (
    <PageHeader
      back
      eyebrow={order.data ? fill(copy.eyebrow, { n: order.data.number }) : undefined}
      title={copy.title}
    />
  )

  return booked ? (
    <Screen withTabBar={false} header={header}>
      <StaggerItem index={0}>
        <ShipBookedCard
          parcel={booked.parcel}
          askedFor={booked.askedFor}
          courierLabel={courier?.label ?? booked.parcel.provider}
          hasPickup={courier?.hasPickup ?? false}
          onDone={handleDone}
        />
      </StaggerItem>
    </Screen>
  ) : ready && !blocked ? (
    <ShipForm
      draft={draft.data as NonNullable<typeof draft.data>}
      order={toShip}
      beforeShipmentId={order.data?.shipment?.id ?? null}
      onBooked={(parcel, askedFor) => {
        setBooked({ parcel, askedFor })
        showSuccess('shipped')
      }}
    />
  ) : (
    <Screen withTabBar={false} header={header}>
      {failed ? (
        <ErrorCard message={errorMessage(failed)} onRetry={handleRetry} />
      ) : blocked ? (
        <EmptyCard icon={PackageX} title={blocked} />
      ) : order.isSuccess && draft.isSuccess && !toShip ? (
        <EmptyCard icon={PackageX} title={copy.blocked.cannot} />
      ) : (
        <OrderSkeleton />
      )}
    </Screen>
  )
}
