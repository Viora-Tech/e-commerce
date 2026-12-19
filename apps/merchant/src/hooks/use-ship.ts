import { type QueryClient, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { QuoteParcel } from '@/lib/shipment-types'

/** What can be booked for an order: its parcels, boxes and connected couriers. */
export function useShipDraft(orderId: string) {
  return useQuery({
    queryKey: ['shipments', 'prepare', orderId],
    queryFn: () => api.shipments.prepare({ orderIds: [orderId] }),
    staleTime: 0,
  })
}

/**
 * Every courier's price for this parcel. Asked once per package (the caller waits for the typing
 * to stop) and not again on focus: each ask goes out to the couriers.
 */
export function useCourierQuote(parcel: QuoteParcel | null) {
  return useQuery({
    queryKey: ['shipQuote', parcel],
    enabled: parcel !== null,
    queryFn: async ({ signal }) => {
      const [quote] = await api.shipments.quote({ parcels: parcel ? [parcel] : [] }, { signal })
      return quote ?? null
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** Everything a booking, pickup or return changes: the lists, the order, Home's counts. */
export function refreshShipping(client: QueryClient): Promise<unknown> {
  return Promise.all(
    ['orders', 'shipments', 'home', 'dashboard'].map((key) =>
      client.invalidateQueries({ queryKey: [key] }),
    ),
  )
}
