import { useState } from 'react'
import type { PickupGroup } from '@/lib/shipment-types'
import BottomSheet from './bottom-sheet'
import PickupPanel from './pickup-panel'

type PickupSheetProps = {
  /** The group the sheet was opened for, kept by the caller while the lists refresh; null closed. */
  group: PickupGroup | null
  shipmentIds: string[]
  onClose: () => void
}

/** The pickup request in its own bottom sheet (Shipments, and right after booking). */
export default function PickupSheet({ group, shipmentIds, onClose }: PickupSheetProps) {
  // Hooks
  const [busy, setBusy] = useState(false)

  return (
    <BottomSheet open={group !== null} busy={busy} onClose={onClose}>
      {group ? (
        <PickupPanel group={group} shipmentIds={shipmentIds} onBusy={setBusy} onClose={onClose} />
      ) : null}
    </BottomSheet>
  )
}
