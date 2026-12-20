import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { retryUnsure } from '@/lib/api-error'

/** The Shipments tabs (Figma V2). */
export const SHIPMENTS_TABS = ['action', 'pickup', 'transit'] as const
export type ShipmentsTab = (typeof SHIPMENTS_TABS)[number]

const PER_PAGE = 25
/** Booked parcels read to find which couriers have some waiting; the server adds the rest. */
const PICKUP_ASK = 100

type Filter = { status: string[]; onPickup?: boolean }

const FILTERS: Record<'pickup' | 'transit', Filter> = {
  pickup: { status: ['created'] },
  transit: { status: ['picked_up', 'in_transit', 'out_for_delivery'] },
}

/** Parcels of a tab, or of every status while searching, 25 at a time. */
export function useShipmentList(tab: 'pickup' | 'transit', search: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['shipments', 'list', search ? 'search' : tab, search],
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.shipments.list({
        ...(search ? { search } : FILTERS[tab]),
        page: pageParam,
        perPage: PER_PAGE,
      }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

/** Failed deliveries waiting for a decision, 25 at a time. */
export function useNdrQueue(enabled = true) {
  return useInfiniteQuery({
    queryKey: ['shipments', 'ndr'],
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.shipments.listNdrQueue({ page: pageParam, perPage: PER_PAGE }),
    getNextPageParam: (last, pages) =>
      pages.length * PER_PAGE < last.total ? pages.length + 1 : undefined,
  })
}

export function useShipmentCounts(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['shipments', 'counts'],
    queryFn: () => api.shipments.counts(),
    retry: retryUnsure,
  })
}

/** Parcels with no pickup yet, per courier and place, with the pickups they could join. */
export function usePickupGroups() {
  return useQuery({
    queryKey: ['shipments', 'pickupGroups'],
    queryFn: async () => {
      const booked = await api.shipments.list({
        status: ['created'],
        onPickup: false,
        page: 1,
        perPage: PICKUP_ASK,
      })
      const ids = booked.items.map((s) => s.id)
      if (ids.length === 0) return []
      return (await api.shipments.listPickupOptions({ shipmentIds: ids })).groups
    },
  })
}

/** One parcel's pickup group (the order page, and right after booking); null when none. */
export function useParcelPickup(shipmentId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['shipments', 'pickupGroup', shipmentId],
    enabled: enabled && shipmentId !== null,
    staleTime: 0,
    queryFn: async () => {
      const { groups } = await api.shipments.listPickupOptions({
        shipmentIds: shipmentId ? [shipmentId] : [],
      })
      return groups.find((g) => g.parcels.some((p) => p.shipmentId === shipmentId)) ?? null
    },
  })
}

/** Up to three pictures of what waits for a pickup, from the newest orders. */
export function usePickupPhotos(orderIds: string[]) {
  const ids = [...new Set(orderIds)].slice(0, 3)
  return useQuery({
    queryKey: ['orderPhotos', ids],
    enabled: ids.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const peeks = await Promise.all(ids.map((id) => api.orders.linePeek({ id })))
      return peeks.flatMap((lines) => {
        const first = lines[0]
        return first ? [first] : []
      })
    },
  })
}
