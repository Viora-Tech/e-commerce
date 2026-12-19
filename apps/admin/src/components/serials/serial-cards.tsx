'use client'

import { Card } from '@commerce/ui/shadcn/card'
import StatTile from '@/components/layout/stat-tile'
import { serialsContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'

type SerialCardsProps = {
  /** `null` while the page loads. */
  totals: Awaited<ReturnType<typeof api.serials.totals>> | null
  /** Opens the products with serials missing; only offered while some are. */
  onMissing: () => void
}

const CARD = 'gap-0 overflow-hidden rounded-lg p-0'

/** The four cards over the list: in stock, with customers, replaced and missing serials. */
export default function SerialCards({ totals, onMissing }: SerialCardsProps) {
  // Hooks
  const { cards: copy } = useCopy(serialsContent)
  const fmt = useFormat()

  // Helpers
  const units = (n: number) => copy.units(fmt.number(n), n === 1)

  // Render logic
  const tiles = [
    {
      label: copy.inStock,
      n: totals?.inStock,
      note: totals ? copy.inStockNote(totals.trackedProducts) : '',
    },
    {
      label: copy.withCustomers,
      n: totals?.withCustomers,
      note: totals?.soldSince ? copy.soldSince(fmt.date(totals.soldSince)) : copy.noneSold,
    },
    {
      label: copy.replaced,
      n: totals?.replaced,
      note: totals?.waitingForBrand ? copy.waiting(totals.waitingForBrand) : copy.noneWaiting,
    },
  ]

  return (
    <div className="grid grid-cols-1 gap-3 min-[26rem]:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <Card key={t.label} className={CARD}>
          <StatTile label={t.label} value={units(t.n ?? 0)} note={t.note} loading={!totals} />
        </Card>
      ))}
      <Card className={CARD}>
        <StatTile
          label={copy.missing}
          value={units(totals?.missing ?? 0)}
          note={totals?.missing === 0 ? copy.noneMissing : copy.missingNote}
          loading={!totals}
          {...(totals && totals.missing > 0 ? { onSelect: onMissing } : {})}
          className="h-full w-full"
        />
      </Card>
    </div>
  )
}
