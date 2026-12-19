import { Check } from 'lucide-react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useNdrQueue, usePickupGroups, useShipmentList } from '@/hooks/use-shipments'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import type { PickupGroup } from '@/lib/shipment-types'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import NdrCard from './ndr-card'
import OrderGroupLabel from './order-group-label'
import PickupCard from './pickup-card'
import PillButton from './pill-button'
import ShipmentList from './shipment-list'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'

type ShipmentsActionProps = {
  canAct: boolean
  onPickup: (group: PickupGroup) => void
  onSeeTransit: () => void
}

/** Parcels on the way shown under what needs doing. */
const PEEK = 5

/** Needs action: pickups to book, failed deliveries to answer, then a look at what is moving. */
export default function ShipmentsAction({ canAct, onPickup, onSeeTransit }: ShipmentsActionProps) {
  // Hooks
  const copy = useCopy(shipmentsCopy, shipmentsHi)
  const groups = usePickupGroups()
  const ndr = useNdrQueue()
  const transit = useShipmentList('transit', '')

  // Event handlers
  const handleRetry = () => {
    for (const read of [groups, ndr]) if (read.isError) read.refetch()
  }

  // Render logic
  const failures = ndr.data?.pages.flatMap((p) => p.items) ?? []
  const pickups = groups.data ?? []
  const moving = transit.data?.pages[0]
  const error = groups.error ?? ndr.error
  const loading = groups.isPending || ndr.isPending
  const clear = !loading && !error && pickups.length === 0 && failures.length === 0

  return (
    <>
      {error ? <ErrorCard message={errorMessage(error)} onRetry={handleRetry} /> : null}
      {loading && !error ? <SkeletonRows rows={3} /> : null}
      {clear ? (
        <EmptyCard icon={Check} title={copy.empty.action} body={copy.empty.actionBody} />
      ) : null}
      {pickups.map((g, i) => (
        <StaggerItem key={g.key} index={i}>
          <PickupCard group={g} onBook={canAct ? () => onPickup(g) : undefined} />
        </StaggerItem>
      ))}
      {failures.map((item, i) => (
        <StaggerItem key={item.id} index={pickups.length + i}>
          <NdrCard item={item} canAct={canAct} />
        </StaggerItem>
      ))}
      {ndr.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={ndr.isFetchingNextPage}
          onPress={() => ndr.fetchNextPage()}
        />
      ) : null}
      {moving && moving.items.length > 0 ? (
        <>
          <OrderGroupLabel label={`${copy.inTransit} · ${moving.total}`} />
          <ShipmentList items={moving.items.slice(0, PEEK)} />
          {moving.total > PEEK ? (
            <PillButton label={copy.seeAll} tone="light" onPress={onSeeTransit} />
          ) : null}
        </>
      ) : null}
    </>
  )
}
