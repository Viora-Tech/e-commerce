import { usePackScan } from '@/components/serials/use-pack-scan'
import type { DraftParcel, ShipmentDraft } from './flow-state'

/**
 * Serials scanned on Create shipment: the parcel's items that track serials, for the units going
 * now (a partial shipment needs fewer). Read again whenever the order is, such as after a split.
 */
export function useShipmentScan(
  orderId: string,
  draft: ShipmentDraft | null,
  parcelId: string | null,
  shown: (parcel: DraftParcel) => DraftParcel,
) {
  // Hooks
  const parcels = draft?.orders[0]?.parcels
  const parcel = parcels?.find((p) => p.id === parcelId) ?? parcels?.[0]
  const now = parcel ? shown(parcel) : undefined

  return usePackScan({
    orderId,
    parcelId: parcel?.id,
    enabled: parcel !== undefined,
    reload: draft,
    share: (lineId) => {
      const all = parcel?.lines.find((l) => l.id === lineId)?.quantity ?? 0
      const going = now?.lines.find((l) => l.id === lineId)?.quantity ?? 0
      return all > 0 ? going / all : 0
    },
  })
}
