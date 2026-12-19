import { keptPicks, packId, pickedLines, unitsLeft } from '@/lib/pack-serials'
import { useKept } from './use-kept'
import { refreshSerials, usePackingSerials } from './use-serials'

/** The serials of the parcel about to be booked: what it needs, what was scanned, what is left. */
export function usePackSerials(orderId: string, parcelId: string | null) {
  const id = packId(orderId, parcelId)
  const packing = usePackingSerials(orderId, parcelId)
  const picks = useKept(keptPicks, id)
  const items = (packing.data?.items ?? []).filter((i) => i.toScan > 0)

  return {
    id,
    items,
    picks,
    /** Units that would go out without a serial; 0 when nothing here takes one. */
    left: unitsLeft(items, picks),
    lines: pickedLines(picks),
    /** Not there for this parcel is not a failure: nothing to scan, booking goes on as before. */
    failed: packing.isError && (packing.error as { code?: unknown }).code !== 'NOT_FOUND',
    retry: () => packing.refetch(),
    /** The parcel is booked: its units are sold now, so what was read about them is old. */
    booked: () => {
      if (items.length === 0) return
      keptPicks.clear(id)
      refreshSerials().catch(() => undefined)
    },
  }
}

export type PackSerials = ReturnType<typeof usePackSerials>
