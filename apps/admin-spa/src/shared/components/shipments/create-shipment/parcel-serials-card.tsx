'use client'

import DataCard from '@/components/layout/data-card'
import PackSerials from '@/components/serials/pack-serials'
import type { PackScan } from '@/components/serials/use-pack-scan'
import { packSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type ParcelSerialsCardProps = { scan: PackScan }

/** Create shipment's serial numbers; not drawn when nothing in the parcel tracks them. */
export default function ParcelSerialsCard({ scan }: ParcelSerialsCardProps) {
  // Hooks
  const copy = useCopy(packSerialsContent)

  // Early returns
  if (scan.items.length === 0) return null

  // Render logic
  return (
    <DataCard title={copy.title}>
      <PackSerials scan={scan} />
    </DataCard>
  )
}
