import type { ApiClient } from '@commerce/api/client'

/** The shipment answers the app reads, straight off the admin API's router. */
export type ShipmentDraft = Awaited<ReturnType<ApiClient['shipments']['prepare']>>
export type DraftOrder = ShipmentDraft['orders'][number]
export type DraftParcel = DraftOrder['parcels'][number]
export type ParcelQuote = Awaited<ReturnType<ApiClient['shipments']['quote']>>[number]
export type CourierRow = ParcelQuote['options'][number]
export type QuoteParcel = Parameters<ApiClient['shipments']['quote']>[0]['parcels'][number]
export type BookInput = Parameters<ApiClient['orders']['createShipment']>[0]
export type ShipmentListItem = Awaited<ReturnType<ApiClient['shipments']['list']>>['items'][number]
export type NdrItem = Awaited<ReturnType<ApiClient['shipments']['listNdrQueue']>>['items'][number]
export type PickupGroup = Awaited<
  ReturnType<ApiClient['shipments']['listPickupOptions']>
>['groups'][number]

/** What the app shows once a parcel is booked: the server's answer, never what was asked for. */
export type BookedParcel = {
  id: string
  provider: string
  serviceLabel: string | null
  waybill: string | null
  labelUrl: string | null
  trackingUrl: string | null
  pickupId: string | null
  courierChargePaise: number | null
}
