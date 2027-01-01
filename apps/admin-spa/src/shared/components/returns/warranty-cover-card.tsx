import DataCard from '@/components/layout/data-card'
import LabeledGroup from '@/components/layout/labeled-group'
import LineItemRow from '@/components/layout/line-item-row'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { warrantyTermText } from '@/lib/warranty-term'
import { variantName, type WarrantySide } from './aftercare-types'
import type { ReturnDetail } from './return-types'

type WarrantyCoverCardProps = { detail: ReturnDetail; warranty: WarrantySide }

/** The claimed item, how long it is covered, its serial number and how it arrived. */
export default function WarrantyCoverCard({ detail: r, warranty }: WarrantyCoverCardProps) {
  // Hooks
  const { cover: copy } = useCopy(warrantyDetailContent)
  const fmt = useFormat()

  // Render logic
  const c = warranty.cover
  const line = r.lines[0]
  const ordered = c?.startFrom === 'ordered'
  const from =
    c?.termFrom === 'brand'
      ? c.brand
      : c?.termFrom === 'product'
        ? copy.from.product
        : copy.from.usual
  const facts = [
    {
      label: ordered ? copy.orderedOn : copy.deliveredOn,
      value: c?.startsAt ? fmt.date(c.startsAt) : '-',
    },
    {
      label: copy.warranty,
      value: `${warrantyTermText(c?.term ?? null, copy.units, copy.none)}${from ? ` (${from})` : ''}`,
    },
    { label: copy.until, value: c?.endsAt ? fmt.date(c.endsAt) : '-' },
    { label: copy.serial, value: r.serialNumber ?? '-', mono: r.serialNumber !== null },
    {
      label: copy.usedBefore,
      value:
        warranty.usedOn.length === 0
          ? copy.no
          : warranty.usedOn.map((u) => (
              <Link
                key={u.id}
                href={routes.orders.returnDetail(u.id)}
                className="mr-2 text-danger underline-offset-4 hover:underline"
              >
                {u.label}
              </Link>
            )),
      hidden: !r.serialNumber,
    },
    {
      label: copy.condition,
      value: r.condition ? (copy.conditions[r.condition] ?? r.condition) : '-',
      hidden: !r.receivedAt,
    },
  ].filter((f) => !f.hidden)

  return (
    <DataCard
      title={
        <>
          {copy.title}
          <StatusChip tone={c?.covered ? 'success' : 'neutral'}>
            {c?.covered ? copy.in : c?.term ? copy.out : copy.none}
          </StatusChip>
        </>
      }
      bodyClassName="flex flex-col gap-4"
    >
      {line ? (
        <ul>
          <LineItemRow
            imageUrl={line.imageUrl}
            title={line.title}
            subtitle={variantName(line.variantTitle, '')}
            quantity={copy.quantity(line.returnQuantity)}
            amount={fmt.money(line.returnQuantity * line.unitPricePaise)}
          />
        </ul>
      ) : null}
      <div className="grid grid-cols-2 gap-4 border-t border-hairline pt-4 sm:grid-cols-3">
        {facts.map((f) => (
          <LabeledGroup key={f.label} label={f.label}>
            <p className={f.mono ? 'break-all font-mono text-body' : 'text-body'}>{f.value}</p>
          </LabeledGroup>
        ))}
      </div>
      {ordered ? <p className="text-caption text-muted-foreground">{copy.orderedHint}</p> : null}
    </DataCard>
  )
}
