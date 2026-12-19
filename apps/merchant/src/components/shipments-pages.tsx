import { type LucideIcon, SearchX } from 'lucide-react-native'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useShipmentList } from '@/hooks/use-shipments'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import PillButton from './pill-button'
import ShipmentList from './shipment-list'
import SkeletonRows from './skeleton-rows'

type ShipmentsPagesProps = {
  tab: 'pickup' | 'transit'
  /** Looks through every status instead of the tab when set. */
  search: string
  emptyIcon: LucideIcon
}

/** A paged list of parcels: one tab, or what the search found. */
export default function ShipmentsPages({ tab, search, emptyIcon }: ShipmentsPagesProps) {
  // Hooks
  const copy = useCopy(shipmentsCopy, shipmentsHi)
  const list = useShipmentList(tab, search)

  // Render logic
  const items = list.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      {list.isPending ? (
        <SkeletonRows rows={6} />
      ) : list.isError ? (
        <ErrorCard message={errorMessage(list.error)} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyCard
          icon={search ? SearchX : emptyIcon}
          title={search ? fill(copy.noMatch, { q: search }) : copy.empty[tab]}
        />
      ) : (
        <ShipmentList items={items} />
      )}
      {list.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={list.isFetchingNextPage}
          onPress={() => list.fetchNextPage()}
        />
      ) : null}
    </>
  )
}
