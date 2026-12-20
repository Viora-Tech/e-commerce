import { useQueryClient } from '@tanstack/react-query'
import { Package, Search, Truck, X } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import IconButton from '@/components/icon-button'
import OrderGroupLabel from '@/components/order-group-label'
import PageHeader from '@/components/page-header'
import PickupCard from '@/components/pickup-card'
import PickupSheet from '@/components/pickup-sheet'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import ShipmentsAction from '@/components/shipments-action'
import ShipmentsPages from '@/components/shipments-pages'
import StaggerItem from '@/components/stagger-item'
import { shipmentsHi } from '@/data/hi/shipments'
import { shipmentsCopy } from '@/data/shipments'
import { useAskedTab } from '@/hooks/use-asked-tab'
import { useDebounced } from '@/hooks/use-debounced'
import { useCan } from '@/hooks/use-member'
import {
  SHIPMENTS_TABS,
  type ShipmentsTab,
  usePickupGroups,
  useShipmentCounts,
} from '@/hooks/use-shipments'
import { fill, useCopy } from '@/lib/copy'
import { tabCount } from '@/lib/format'
import type { PickupGroup } from '@/lib/shipment-types'

/** Shipments (Figma V2): what needs doing, parcels waiting for a pickup, parcels on the way. */
export default function ShipmentsScreen() {
  // Hooks
  const copy = useCopy(shipmentsCopy, shipmentsHi)
  const client = useQueryClient()
  const can = useCan()
  const counts = useShipmentCounts()
  const groups = usePickupGroups()
  const [tab, setTab] = useAskedTab<ShipmentsTab>(SHIPMENTS_TABS, 'action')
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const settled = useDebounced(typed.trim())
  const [booking, setBooking] = useState<PickupGroup | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await client.refetchQueries({ queryKey: ['shipments'], type: 'active' })
    setRefreshing(false)
  }
  const handleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }

  // Render logic
  const canAct = can('orders.fulfil')
  const search = searching ? settled : ''
  const c = counts.data
  const eyebrow = !c
    ? undefined
    : c.needsAttention + c.booked > 0
      ? fill(copy.eyebrow, { n: c.needsAttention, m: c.booked })
      : copy.allClear
  const options = [
    { value: 'action' as const, label: copy.tabs.action, count: tabCount(c?.needsAttention) },
    {
      value: 'pickup' as const,
      label: copy.tabs.pickup,
      count: tabCount(c ? c.booked + c.toPickUp : undefined),
    },
    { value: 'transit' as const, label: copy.tabs.transit, count: tabCount(c?.inTransit) },
  ]

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <IconButton
              icon={searching ? X : Search}
              label={searching ? copy.closeSearch : copy.openSearch}
              onPress={handleSearch}
            />
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {searching ? (
        <SearchField
          value={typed}
          placeholder={copy.search}
          clearLabel={copy.closeSearch}
          onChange={setTyped}
        />
      ) : (
        <SegmentedTabs options={options} value={tab} onChange={setTab} />
      )}
      {/* Keyed by the tab, so its cards come in one after another each time it is opened. */}
      <Fragment key={search ? 'search' : tab}>
        {search ? (
          <ShipmentsPages tab="transit" search={search} emptyIcon={Package} />
        ) : tab === 'action' ? (
          <ShipmentsAction
            canAct={canAct}
            onPickup={setBooking}
            onSeeTransit={() => setTab('transit')}
          />
        ) : tab === 'pickup' ? (
          <>
            {(groups.data ?? []).map((g, i) => (
              <StaggerItem key={g.key} index={i}>
                <PickupCard group={g} onBook={canAct ? () => setBooking(g) : undefined} />
              </StaggerItem>
            ))}
            {c && c.booked + c.toPickUp > 0 ? <OrderGroupLabel label={copy.booked} /> : null}
            <ShipmentsPages tab="pickup" search="" emptyIcon={Package} />
          </>
        ) : (
          <ShipmentsPages tab="transit" search="" emptyIcon={Truck} />
        )}
      </Fragment>
      <PickupSheet
        group={booking}
        shipmentIds={booking?.parcels.map((p) => p.shipmentId) ?? []}
        onClose={() => setBooking(null)}
      />
    </Screen>
  )
}
