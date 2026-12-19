import { useState } from 'react'
import {
  courierList,
  openParcels,
  type PackageForm,
  packageFor,
  parsePackage,
  pickedRow,
  quoteParcel,
  startsInsured,
} from '@/lib/ship-flow'
import type { DraftOrder, DraftParcel, ShipmentDraft } from '@/lib/shipment-types'
import { useDebounced } from './use-debounced'
import { useCourierQuote } from './use-ship'

/** Wait for the typing to stop: every change of weight or size asks all couriers again. */
const QUOTE_PAUSE_MS = 600

export const parcelKey = (p: DraftParcel) => p.id ?? 'whole'

/** Create shipment's answers so far: the parcel, its package, the couriers' prices and the pick. */
export function useShipForm(draft: ShipmentDraft, order: DraftOrder) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [typed, setTyped] = useState<PackageForm | null>(null)
  const [tapped, setTapped] = useState<string | null>(null)
  const [insureTap, setInsureTap] = useState<boolean | null>(null)

  const parcels = openParcels(order)
  const parcel = parcels.find((p) => parcelKey(p) === openKey) ?? (parcels[0] as DraftParcel)
  const cod = order.paymentMode === 'cod'
  const form = typed ?? packageFor(order, parcel, draft)
  // The COD amount does not change a courier's price, so prices still show while it is empty.
  const sized = parsePackage(form, false)
  const ask = sized ? JSON.stringify(quoteParcel(order, parcel, sized)) : ''
  const asked = useDebounced(ask, QUOTE_PAUSE_MS)
  const quote = useCourierQuote(asked ? JSON.parse(asked) : null)

  const insured = insureTap ?? startsInsured(quote.data ?? undefined, draft)
  const rows = courierList(quote.data?.options ?? [], insured)
  // A price on screen always belongs to the package on screen, or nothing can be booked.
  const pricing = ask !== asked || quote.isFetching

  return {
    parcels,
    parcel,
    cod,
    form,
    parsed: parsePackage(form, cod),
    sized: sized !== null,
    quote,
    pricing,
    insured,
    rows,
    row: pricing || quote.isError ? null : pickedRow(rows, tapped),
    change: setTyped,
    pick: setTapped,
    insure: setInsureTap,
    openParcel: (key: string) => {
      setOpenKey(key)
      setTyped(null)
      setTapped(null)
      setInsureTap(null)
    },
  }
}
